import * as v from "valibot";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import { z as z3 } from "zod3";
import createEnvDefault, { createEnv, EnvValidationError, type StandardSchemaV1 } from "../src/index";

const server = { isServer: true } as const;
const client = { isServer: false } as const;

describe("on the server", () => {
  it("returns the validated values, typed by each schema's output", () => {
    const env = createEnv(
      {
        server: { DATABASE_URL: z.url(), PORT: z.coerce.number().default(3000), DEBUG: z.stringbool().optional() },
        client: { NEXT_PUBLIC_SITE: z.string() },
      },
      {
        server: { DATABASE_URL: "postgres://db/app", PORT: "8080", DEBUG: undefined },
        client: { NEXT_PUBLIC_SITE: "asrar" },
      },
      server,
    );
    expect(env).toEqual({ DATABASE_URL: "postgres://db/app", PORT: 8080, DEBUG: undefined, NEXT_PUBLIC_SITE: "asrar" });
    expectTypeOf(env.PORT).toEqualTypeOf<number>();
    expectTypeOf(env.DATABASE_URL).toEqualTypeOf<string>();
    expectTypeOf(env.DEBUG).toEqualTypeOf<boolean | undefined>();
    expectTypeOf(env.NEXT_PUBLIC_SITE).toEqualTypeOf<string>();
  });

  it("applies defaults and transforms (1.x returned the raw strings)", () => {
    const env = createEnv({ server: { PORT: z.coerce.number().default(3000) } }, { server: { PORT: undefined } }, server);
    expect(env.PORT).toBe(3000);
  });

  it("lists every invalid variable in one error", () => {
    const run = () =>
      createEnv(
        { server: { DATABASE_URL: z.url(), SECRET: z.string().min(32) }, client: { NEXT_PUBLIC_SITE: z.string() } },
        { server: { DATABASE_URL: "nope", SECRET: "short" }, client: { NEXT_PUBLIC_SITE: undefined } },
        server,
      );
    expect(run).toThrow(EnvValidationError);
    try {
      run();
    } catch (error) {
      const { issues, message } = error as EnvValidationError;
      expect(issues.map((i) => i.key)).toEqual(["DATABASE_URL", "SECRET", "NEXT_PUBLIC_SITE"]);
      expect(message).toMatch(/^❌ Invalid environment variables:\n {2}DATABASE_URL: /);
    }
  });

  it("returns a frozen object", () => {
    const env = createEnv({ server: { A: z.string() } }, { server: { A: "a" } }, server);
    expect(Object.isFrozen(env)).toBe(true);
  });
});

describe("in the browser", () => {
  const schema = { server: { DATABASE_URL: z.url() }, client: { NEXT_PUBLIC_SITE: z.string() } };

  it("checks only client variables, since server ones aren't there", () => {
    const env = createEnv(schema, { server: { DATABASE_URL: undefined }, client: { NEXT_PUBLIC_SITE: "asrar" } }, client);
    expect(env.NEXT_PUBLIC_SITE).toBe("asrar");
  });

  it("throws when client code reads a server variable", () => {
    const env = createEnv(schema, { server: { DATABASE_URL: undefined }, client: { NEXT_PUBLIC_SITE: "asrar" } }, client);
    expect(() => env.DATABASE_URL).toThrow(/"DATABASE_URL" is a server-side environment variable/);
  });

  it("lets you decide what a server read does", () => {
    const onInvalidAccess = vi.fn((key: string): never => {
      throw new Error(`no ${key}`);
    });
    const env = createEnv(schema, { server: { DATABASE_URL: undefined }, client: { NEXT_PUBLIC_SITE: "x" } }, { ...client, onInvalidAccess });
    expect(() => env.DATABASE_URL).toThrow("no DATABASE_URL");
    expect(onInvalidAccess).toHaveBeenCalledWith("DATABASE_URL");
  });

  it("doesn't trip on keys frameworks probe (then, $$typeof, symbols)", () => {
    const env = createEnv(schema, { server: { DATABASE_URL: undefined }, client: { NEXT_PUBLIC_SITE: "x" } }, client) as Record<
      PropertyKey,
      unknown
    >;
    expect(env.then).toBeUndefined();
    expect(env.$$typeof).toBeUndefined();
    expect(env[Symbol.toStringTag]).toBeUndefined();
  });
});

describe("options", () => {
  it("emptyStringAsUndefined: API_URL= counts as missing", () => {
    const schema = { server: { API_URL: z.string() } };
    expect(createEnv(schema, { server: { API_URL: "" } }, server).API_URL).toBe("");
    expect(() => createEnv(schema, { server: { API_URL: "" } }, { ...server, emptyStringAsUndefined: true })).toThrow(/API_URL/);
    const withDefault = createEnv(
      { server: { PORT: z.coerce.number().default(3000) } },
      { server: { PORT: "" } },
      { ...server, emptyStringAsUndefined: true },
    );
    expect(withDefault.PORT).toBe(3000);
  });

  it("clientPrefix: client variables need it, server variables must not have it", () => {
    expect(() =>
      createEnv({ client: { SITE: z.string() } }, { client: { SITE: "x" } }, { ...server, clientPrefix: "NEXT_PUBLIC_" }),
    ).toThrow('Client variables must start with "NEXT_PUBLIC_": SITE.');
    expect(() =>
      createEnv(
        { server: { NEXT_PUBLIC_SECRET: z.string() } },
        { server: { NEXT_PUBLIC_SECRET: "x" } },
        { ...server, clientPrefix: "NEXT_PUBLIC_" },
      ),
    ).toThrow(/must not start with "NEXT_PUBLIC_", which makes them public: NEXT_PUBLIC_SECRET/);
  });

  it("skipValidation: returns the values as they are", () => {
    const env = createEnv({ server: { PORT: z.coerce.number() } }, { server: { PORT: "nope" } }, { ...server, skipValidation: true });
    expect(env.PORT).toBe("nope");
  });

  it("onValidationError: replaces the default error", () => {
    const onValidationError = vi.fn((): never => {
      throw new Error("custom");
    });
    expect(() => createEnv({ server: { A: z.string() } }, { server: { A: undefined } }, { ...server, onValidationError })).toThrow("custom");
    expect(onValidationError).toHaveBeenCalledWith([{ key: "A", message: expect.any(String) }]);
  });
});

describe("mistakes in the definition", () => {
  it("refuses a variable declared on both sides", () => {
    expect(() =>
      createEnv({ server: { SITE: z.string() }, client: { SITE: z.string() } }, { server: { SITE: "a" }, client: { SITE: "a" } }, server),
    ).toThrow("SITE is declared as both a server and a client variable.");
  });

  it("refuses async schemas: environment variables are checked synchronously", () => {
    const schema = { server: { A: z.string().refine(async () => true) } };
    expect(() => createEnv(schema, { server: { A: "a" } }, server)).toThrow(/validates asynchronously/);
  });

  it("asks for a value for every schema, and only for those (type-level)", () => {
    const schema = { server: { A: z.string(), B: z.string() } };
    // @ts-expect-error B is missing
    expect(() => createEnv(schema, { server: { A: "a" } }, server)).toThrow(/B/);
    // @ts-expect-error C has no schema
    createEnv(schema, { server: { A: "a", B: "b", C: "c" } }, server);
  });
});

describe("schema libraries", () => {
  it("works with Zod 3", () => {
    const env = createEnv({ server: { PORT: z3.coerce.number().default(3000) } }, { server: { PORT: "4000" } }, server);
    expect(env.PORT).toBe(4000);
    expectTypeOf(env.PORT).toEqualTypeOf<number>();
  });

  it("works with Valibot", () => {
    const env = createEnv(
      { server: { PORT: v.pipe(v.string(), v.transform(Number)) }, client: { NEXT_PUBLIC_SITE: v.string() } },
      { server: { PORT: "4000" }, client: { NEXT_PUBLIC_SITE: "asrar" } },
      server,
    );
    expect(env).toEqual({ PORT: 4000, NEXT_PUBLIC_SITE: "asrar" });
    expectTypeOf(env.PORT).toEqualTypeOf<number>();
  });

  it("works with any Standard Schema", () => {
    const yes: StandardSchemaV1<unknown, "yes"> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) => (value === "yes" ? { value: "yes" } : { issues: [{ message: "must be yes" }] }),
      },
    };
    expect(createEnv({ server: { OK: yes } }, { server: { OK: "yes" } }, server).OK).toBe("yes");
    expect(() => createEnv({ server: { OK: yes } }, { server: { OK: "no" } }, server)).toThrow("OK: must be yes");
  });
});

describe("1.x compatibility", () => {
  it("keeps the default export and the createEnv(schema, env) call", () => {
    const env = createEnvDefault(
      { server: { PORT: z.string() }, client: { NEXT_PUBLIC_A: z.string() } },
      { server: { PORT: "3000" }, client: { NEXT_PUBLIC_A: "a" } },
    );
    expect(env).toEqual({ PORT: "3000", NEXT_PUBLIC_A: "a" });
  });
});
