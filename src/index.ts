import type { StandardSchemaV1 } from "./standard-schema";

export type { StandardSchemaV1 } from "./standard-schema";

/** Schemas by variable name: any Standard Schema (Zod 3.24+, Zod 4, Valibot, ArkType…). */
export type Schemas = Record<string, StandardSchemaV1>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};
type Output<S extends Schemas> = { [K in keyof S]: StandardSchemaV1.InferOutput<S[K]> };

/** The validated variables: each one typed by its schema's output (z.coerce.number() → number). */
export type Env<TServer extends Schemas, TClient extends Schemas> = Readonly<Simplify<Output<TServer> & Output<TClient>>>;

/** One value per schema key, usually `process.env.X`. Required when there are schemas for that side. */
type Values<S extends Schemas> = { [K in keyof S]: unknown };
export type RuntimeEnv<TServer extends Schemas, TClient extends Schemas> = (keyof TServer extends never
  ? { server?: Record<string, never> }
  : { server: Values<TServer> }) &
  (keyof TClient extends never ? { client?: Record<string, never> } : { client: Values<TClient> });

/** One problem with one variable. */
export type EnvIssue = { key: string; message: string };

export type EnvOptions = {
  /**
   * Treat empty values as missing, so `API_URL=` in a .env file fails a
   * required schema instead of passing as "". Default: false.
   */
  emptyStringAsUndefined?: boolean;
  /**
   * The prefix client variables must have, and server variables must not
   * (e.g. "NEXT_PUBLIC_" for Next.js, "VITE_" for Vite). Checked when createEnv
   * is called, so a server secret can't be declared as a client variable by mistake.
   */
  clientPrefix?: string;
  /**
   * Skip validation and return the values as they are, e.g. while building a
   * Docker image without the real environment. Default: false.
   */
  skipValidation?: boolean;
  /** Whether this code runs on the server. Default: `typeof window === "undefined"`. */
  isServer?: boolean;
  /** Called when variables are invalid. Default: throws an EnvValidationError listing them. */
  onValidationError?: (issues: EnvIssue[]) => never;
  /** Called when client code reads a server variable. Default: throws. */
  onInvalidAccess?: (key: string) => never;
};

/** Thrown when environment variables don't match their schemas. */
export class EnvValidationError extends Error {
  readonly issues: EnvIssue[];
  constructor(issues: EnvIssue[]) {
    const lines = issues.map((issue) => `  ${issue.key}: ${issue.message}`);
    super(`❌ Invalid environment variables:\n${lines.join("\n")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

const defaultOnValidationError = (issues: EnvIssue[]): never => {
  throw new EnvValidationError(issues);
};

const defaultOnInvalidAccess = (key: string): never => {
  throw new Error(`❌ "${key}" is a server-side environment variable: it can't be read on the client.`);
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as PromiseLike<unknown> | null)?.then === "function";

/**
 * Validates environment variables once, at startup, and returns them typed.
 *
 * On the server, server and client variables are checked. In the browser,
 * only client variables are (server ones aren't there), and reading a server
 * variable throws instead of quietly giving undefined.
 *
 * @example
 * import { z } from "zod";
 * import { createEnv } from "ts-env-vars";
 *
 * export const env = createEnv(
 *   {
 *     server: { DATABASE_URL: z.url(), PORT: z.coerce.number().default(3000) },
 *     client: { NEXT_PUBLIC_API_URL: z.url() },
 *   },
 *   {
 *     server: { DATABASE_URL: process.env.DATABASE_URL, PORT: process.env.PORT },
 *     client: { NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL },
 *   },
 * );
 */
export function createEnv<TServer extends Schemas = {}, TClient extends Schemas = {}>(
  schema: { server?: TServer; client?: TClient },
  runtimeEnv: RuntimeEnv<TServer, TClient>,
  options: EnvOptions = {},
): Env<TServer, TClient> {
  const serverSchemas: Schemas = schema.server ?? {};
  const clientSchemas: Schemas = schema.client ?? {};
  const serverKeys = Object.keys(serverSchemas);
  const clientKeys = Object.keys(clientSchemas);

  // Mistakes in the definition itself, reported whatever the environment.
  const both = serverKeys.filter((key) => key in clientSchemas);
  if (both.length) {
    throw new Error(`❌ ${both.join(", ")} ${both.length > 1 ? "are" : "is"} declared as both a server and a client variable.`);
  }
  const prefix = options.clientPrefix;
  if (prefix) {
    const unprefixed = clientKeys.filter((key) => !key.startsWith(prefix));
    if (unprefixed.length) {
      throw new Error(`❌ Client variables must start with "${prefix}": ${unprefixed.join(", ")}.`);
    }
    const exposed = serverKeys.filter((key) => key.startsWith(prefix));
    if (exposed.length) {
      throw new Error(`❌ Server variables must not start with "${prefix}", which makes them public: ${exposed.join(", ")}.`);
    }
  }

  const isServer = options.isServer ?? typeof window === "undefined";
  const given = { ...(runtimeEnv.server as Record<string, unknown> | undefined), ...(runtimeEnv.client as Record<string, unknown> | undefined) };
  const input = (key: string) => {
    const value = given[key];
    return options.emptyStringAsUndefined && value === "" ? undefined : value;
  };
  // In the browser only client variables exist.
  const keys = isServer ? [...serverKeys, ...clientKeys] : clientKeys;
  const schemas: Schemas = { ...serverSchemas, ...clientSchemas };

  const values: Record<string, unknown> = {};
  if (options.skipValidation) {
    for (const key of keys) values[key] = input(key);
  } else {
    const issues: EnvIssue[] = [];
    for (const key of keys) {
      const result = schemas[key]!["~standard"].validate(input(key));
      if (isThenable(result)) {
        throw new TypeError(`❌ The schema of "${key}" validates asynchronously: environment variables are checked synchronously.`);
      }
      if (result.issues) for (const issue of result.issues) issues.push({ key, message: issue.message });
      else values[key] = result.value;
    }
    if (issues.length) return (options.onValidationError ?? defaultOnValidationError)(issues);
  }

  const env = Object.freeze(values);
  if (isServer) return env as Env<TServer, TClient>;

  const onInvalidAccess = options.onInvalidAccess ?? defaultOnInvalidAccess;
  const serverOnly = new Set(serverKeys);
  return new Proxy(env, {
    get(target, key, receiver) {
      if (typeof key === "string" && serverOnly.has(key)) return onInvalidAccess(key);
      return Reflect.get(target, key, receiver);
    },
  }) as Env<TServer, TClient>;
}

export default createEnv;
