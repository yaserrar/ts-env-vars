# ts-env-vars

Type-safe environment variables, checked once at startup.

Describe your variables with [Zod](https://zod.dev) (or Valibot, ArkType, any [Standard Schema](https://standardschema.dev) library), and get back an object whose types come from the schemas: `PORT` is a `number`, `DEBUG` a `boolean`, and a missing `DATABASE_URL` stops the app at startup with a clear message instead of failing later.

Server and client variables are kept apart, for Next.js and other apps that run in both places. In the browser, reading a server variable throws instead of quietly giving `undefined`.

```
❌ Invalid environment variables:
  DATABASE_URL: Invalid URL
  STRIPE_SECRET: Too small: expected string to have >=32 characters
```

## Install

```bash
npm install ts-env-vars zod
```

Zod 3.24 or later and Zod 4 both work. So do Valibot, ArkType and other Standard Schema libraries, without Zod.

## Use

Create one file, for example `src/env.ts`:

```ts
import { z } from "zod";
import { createEnv } from "ts-env-vars";

export const env = createEnv(
  {
    server: {
      DATABASE_URL: z.url(),
      PORT: z.coerce.number().default(3000),
      DEBUG: z.stringbool().default(false),
    },
    client: {
      NEXT_PUBLIC_API_URL: z.url(),
    },
  },
  {
    server: {
      DATABASE_URL: process.env.DATABASE_URL,
      PORT: process.env.PORT,
      DEBUG: process.env.DEBUG,
    },
    client: {
      NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    },
  },
  { clientPrefix: "NEXT_PUBLIC_", emptyStringAsUndefined: true },
);
```

Then import `env` instead of reading `process.env`:

```ts
import { env } from "@/env";

env.PORT; //               number
env.DEBUG; //              boolean
env.NEXT_PUBLIC_API_URL; // string
```

Each client variable is written out in full (`process.env.NEXT_PUBLIC_API_URL`) on purpose: Next.js and Vite only send the variables they find written that way to the browser.

TypeScript asks for a value for every variable you declare, and flags values with no schema, so a typo can't slip through.

## Server and client

| | On the server | In the browser |
| --- | --- | --- |
| Server variables | checked, readable | not checked (they aren't there), reading one throws |
| Client variables | checked, readable | checked, readable |

Whether the code runs on the server is `typeof window === "undefined"`, unless you pass `isServer`.

## Options

The third argument is optional.

| Option | Default | |
| --- | --- | --- |
| `clientPrefix` | none | The prefix client variables must have and server variables must not, e.g. `"NEXT_PUBLIC_"` or `"VITE_"`. A server secret declared with the public prefix is refused at startup. |
| `emptyStringAsUndefined` | `false` | Treat `API_URL=` in a `.env` file as missing, so required variables fail and defaults apply. |
| `skipValidation` | `false` | Return the values without checking them, e.g. while building a Docker image without the real environment. |
| `isServer` | `typeof window === "undefined"` | Override the server/browser detection. |
| `onValidationError` | throws `EnvValidationError` | `(issues) => never`: your own handling of invalid variables. |
| `onInvalidAccess` | throws | `(key) => never`: what happens when browser code reads a server variable. |

`EnvValidationError` has an `issues` array (`{ key, message }`) if you want to show the problems your own way.

## Other schema libraries

Any [Standard Schema](https://standardschema.dev) works, for example [Valibot](https://valibot.dev):

```ts
import * as v from "valibot";
import { createEnv } from "ts-env-vars";

export const env = createEnv(
  { server: { PORT: v.pipe(v.string(), v.transform(Number)) } },
  { server: { PORT: process.env.PORT } },
);
```

Schemas must validate synchronously: async checks are refused.

## From 1.x

The call is the same, `createEnv(schema, env)`, and the default export is still there. What changes:

- **The values are the validated ones.** 1.x returned the raw strings; now `z.coerce.number()` gives a number and `.default()` applies, and the types follow.
- **Invalid variables throw an `EnvValidationError`** with every problem in its message, instead of logging them and throwing a generic error.
- **In the browser, reading a server variable throws.**
- **Zod is a peer dependency:** install it yourself (`npm install zod`), version 3.24 or later.
- **The package is compiled** (ESM and CommonJS, with types), so it works outside Next.js too.

## License

MIT
