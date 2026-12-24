<div align="center">

```text
######## ##    ## ##     ##  ######   ##     ##    ###    ########  ########
##       ###   ## ##     ## ##    ##  ##     ##   ## ##   ##     ## ##     ##
##       ####  ## ##     ## ##        ##     ##  ##   ##  ##     ## ##     ##
######   ## ## ## ##     ## ##   #### ##     ## ##     ## ########  ##     ##
##       ##  ####  ##   ##  ##    ##  ##     ## ######### ##   ##   ##     ##
##       ##   ###   ## ##   ##    ##  ##     ## ##     ## ##    ##  ##     ##
######## ##    ##    ###     ######    #######  ##     ## ##     ## ########
```

### Validate your env config before it breaks your deploy.

[![npm version](https://img.shields.io/npm/v/@virajshoor/envguard.svg?logo=npm)](https://www.npmjs.com/package/@virajshoor/envguard)
[![npm downloads](https://img.shields.io/npm/dm/@virajshoor/envguard.svg?logo=npm)](https://www.npmjs.com/package/@virajshoor/envguard)
[![license](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18.3-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)
[![offline](https://img.shields.io/badge/offline-first-success.svg)](#privacy--offline-first)

</div>

---

A missing `DATABASE_URL`, a blank `JWT_SECRET`, a port set to `banana`, or a
production-only typo can take down a release after the application code was
already fine. `envguard` catches those mistakes where they belong: locally, in
CI, and before runtime.

It validates a `.env` file against a compact, typed `.env.schema` and exits
non-zero when the configuration is wrong. Validation is deterministic,
file-based, framework-independent, and safe to run in an offline pipeline.

```text
Status | Key          | Type   | Required | Reason
-------+--------------+--------+----------+-------------------------------
PASS   | NODE_ENV     | string | yes      | OK
PASS   | PORT         | port   | yes      | OK
FAIL   | DATABASE_URL | uri    | yes      | Missing required key
FAIL   | ADMIN_EMAIL  | email  | no       | Expected a valid email address

2/4 checks failed. Fix your env file before deploying.
```

## Highlights

- **Typed validation** — strings, numbers, booleans, URLs, database URIs,
  emails, ports, JSON, hostnames, IP addresses, UUIDs, durations, semantic
  versions, base64, hex tokens, and enums.
- **Schema ergonomics** — defaults, explicit empty values, length bounds,
  sensitive-key markers, deprecation warnings, regexes, and comments.
- **Cross-key rules** — require, forbid, or group keys based on other local env
  values.
- **Strict mode** — catch env keys that are missing from the schema.
- **Secret hygiene** — optional local warnings for placeholders, weak secrets,
  test credentials, plaintext private keys, insecure production HTTP endpoints,
  and localhost production values.
- **Schema artifacts** — create starter schemas, infer one from an existing
  env file, compose schemas with `@include`, and generate TypeScript
  declarations, sanitized `.env.example` files, and Markdown documentation.
- **Multiple output formats** — table, JSON, compact CI lines, GitHub
  Actions annotations, and SARIF 2.1.0 for code-scanning platforms.
- **Programmatic API** — use the same parser, validator, reporter, generator,
  and secret checks from Node.js.
- **Privacy-first output** — result objects printed by the reporter never
  include env values, terminal control characters are sanitized, and debug logs
  redact parser internals that can contain input values.
- **Zero runtime dependencies** — uses only the Node.js standard library,
  so validation and the GitHub Action run with no network calls once the
  package/action and Node.js are available.
- **Offline validation** — no telemetry, update checks, analytics, provider API
  calls, or network validation.

## Install

```bash
npm install -g @virajshoor/envguard
```

Or run it without a global install:

```bash
npx @virajshoor/envguard check
```

From a clone of this repository:

```bash
git clone https://github.com/virajshoor/envguard.git
cd envguard
npm install
node bin/envguard.js check
```

Requires Node.js **18.3 or newer** at runtime.

## Quick start

```bash
# Create a starter schema
envguard init

# Edit .env.schema to describe the keys your app needs, then validate
envguard check
```

Generate a schema from an existing env file:

```bash
envguard init --from .env.example

# Generate optional rather than required rules
envguard init --from .env.example --optional
```

Overwrite a schema intentionally:

```bash
envguard init --force
```

Generate a schema for a common stack:

```bash
envguard init --preset nextjs
envguard init --preset express
envguard init --preset postgres
```

Inspect the available presets:

```bash
envguard presets
envguard presets --json
```

Validate custom paths, layer multiple files, or validate the real process
environment:

```bash
envguard check --env .env.production
envguard check --env .env.staging --schema config/env.schema

# Later files override earlier files
envguard check --env .env --env .env.production

# Validate process.env without requiring a .env file on disk
envguard check --process-env

# Layer files first, then let real process variables win
envguard check --env .env --process-env
```

## CLI reference

```text
envguard check [--env .env] [--schema .env.schema] [options]
envguard init [--schema .env.schema] [--from .env | --preset name] [--force]
envguard presets [--json]
envguard validate-schema [--schema .env.schema] [--json]
envguard diff [--env .env] [--schema .env.schema] [--json]
envguard types [--schema .env.schema] [--out env.d.ts] [--force]
envguard example [--schema .env.schema] [--out .env.example] [--force]
envguard docs [--schema .env.schema] [--out ENV.md] [--force]
```

### `check`

Validates an env file against a schema.

| Option | Description |
| --- | --- |
| `--env <path>` | Env file to validate. Repeat it to layer files; later files override earlier files. Defaults to `.env` unless `--process-env` is used alone. |
| `--process-env` | Validate string-valued variables from `process.env`. When combined with `--env`, process variables override file values. |
| `--schema <path>` | Schema file. Defaults to `.env.schema`. |
| `--strict` | Fail when the env file contains keys missing from the schema. |
| `--secrets` | Add local secret hygiene warnings. |
| `--format <format>` | Use `table`, `json`, `compact`, `github`, or `sarif` output. |
| `--json` | Shorthand for `--format json`. |
| `--quiet`, `-q` | Suppress passing rows in human-readable output. |
| `--fail-on-warnings` | Exit non-zero when warnings are present. |
| `--no-color` | Disable ANSI colors. `NO_COLOR` is also respected. |
| `--debug` | Print redacted internal parse diagnostics to stderr. |

The exit code is `1` when any check fails. Warnings do not fail validation
unless `--fail-on-warnings` is passed. Malformed empty option values such as
`--env ""` are argument errors and exit with code `2`.

### `init`

Creates `.env.schema` atomically. Unless `--force` is passed, creation uses an
exclusive write and never overwrites an existing schema, even if another process
creates the file at the same time.

```bash
envguard init
envguard init --from .env.example
envguard init --preset prisma
envguard init --schema config/env.schema --force
envguard init --json
```

Unknown preset names include a close-match suggestion when one is available.

### `validate-schema`

Parses and validates a schema without requiring an env file. This is useful in
editor integrations and schema-only CI jobs:

```bash
envguard validate-schema
envguard validate-schema --schema config/env.schema --json
```

### `diff`

Compares key coverage without printing values:

```bash
envguard diff --env .env.example --schema .env.schema
envguard diff --env .env --env .env.production
envguard diff --process-env
envguard diff --json
```

It reports declared keys missing from the selected environment, undocumented
extra env keys, and matched keys. Like `check`, `diff` accepts repeatable
`--env` files and `--process-env`; file values are layered first and process
variables override them when both sources are enabled.

### Generated schema artifacts

`envguard` can derive three reviewable artifacts from a schema. With no `--out`,
content is written to stdout so it can be piped or inspected. With `--out`, the
file is created exclusively and is never overwritten unless `--force` is passed.

```bash
# TypeScript declarations for process.env and coerced application config
envguard types --out env.d.ts

# Use a custom exported interface name or omit NodeJS.ProcessEnv augmentation
envguard types --name AppConfig --no-process-env --out env.d.ts

# A sanitized example file; sensitive defaults are never copied
envguard example --out .env.example

# GitHub-flavored Markdown reference documentation
envguard docs --title "Service environment" --out ENV.md
```

All three commands accept `--json` for a machine-readable success envelope.
Generated examples use safe placeholders for non-sensitive values. Keys marked
`sensitive` or matching sensitive naming conventions are emitted blank and
their schema defaults are redacted in both examples and documentation.

### Version and help

```bash
envguard --help
envguard --version
```

## The `.env.schema` format

Each non-comment line defines one key:

```text
KEY:type:required|optional[:description][:/regex/][:modifier]
```

| Field | Required | Description |
| --- | --- | --- |
| `KEY` | yes | Environment variable name such as `DATABASE_URL`. |
| `type` | yes | A supported type or `enum(...)`. |
| `required` / `optional` | yes | Whether the key must exist in the env file. |
| `description` | no | Human context for the key. |
| `/regex/` | no | Additional pattern applied after type validation. |
| `modifier` | no | Zero or more modifiers, separated by colons. |

Lines beginning with `#` are comments. Schema fields are colon-delimited. Use
`\:` for a literal colon inside a description or conditional reason. Quoted
default values may contain colons.

Example:

```text
# .env.schema
NODE_ENV:enum(development,test,production):required:Application environment
PORT:port:required:HTTP server port:default=3000
DATABASE_URL:uri:required:Database connection URL
ADMIN_EMAIL:email:optional:Admin contact email
FEATURE_FLAGS:boolean:optional:Enable feature flags
API_TOKEN:string:required:API token:min-length=20:sensitive
LEGACY_API_TOKEN:string:optional:Old API token::deprecated=Use API_TOKEN instead
SENTRY_DSN:url:optional:Sentry DSN
@require-if:NODE_ENV=production:SENTRY_DSN:SENTRY_DSN is required in production
```

## Schema composition with `@include`

Large projects can share a base schema and override it locally:

```text
# .env.schema
@include:./shared/base.env.schema

# Rules in this file win over included rules for the same key.
PORT:port:required:Public HTTP port:default=8080
```

Include paths are resolved relative to the schema file that contains them (or
`baseDir` when parsing schema content programmatically). Includes can be nested,
are cycle-checked, and are limited to depth 16 by default. Conditional rules are
merged and duplicate conditional rules are removed. Local rules take precedence
over included rules for the same key.

Programmatic parsing exposes safety and embedding controls:

```js
const schema = parseSchemaFile('.env.schema', {
  rootDir: process.cwd(),   // confine disk includes to this directory
  maxIncludeDepth: 8
});

const virtual = parseSchemaContent('@include:shared\n', {
  baseDir: process.cwd(),
  resolveInclude(includePath, fromDir) {
    if (includePath === 'shared') {
      return {
        content: 'PORT:port:required:Port\n',
        id: 'virtual/shared.schema',
        baseDir: fromDir || process.cwd()
      };
    }
    throw new Error(`Unknown include: ${includePath}`);
  }
});
```

Schemas are trusted local configuration. Review included files with the same
care as the root schema, especially when they contain regular expressions.

## Supported types

| Type | Passes when |
| --- | --- |
| `string` | Value is present and not empty unless `allow-empty` is set. |
| `number` | Value is a finite number such as `42`, `0`, or `3.14`. |
| `number(min,max)` | Number is inside the inclusive range. |
| `integer` | Value is a safe integer such as `42`, `0`, or `-7`. |
| `integer(min,max)` | Integer is inside the inclusive range. |
| `float` | Value is a finite numeric value. |
| `float(min,max)` | Numeric value is inside the inclusive range. |
| `boolean` | Value is `true` or `false`, case-insensitive. |
| `url` | Value is a valid `http` or `https` URL. |
| `uri` | Value is an absolute URI, including database schemes. |
| `uri(scheme,...)` | URI scheme is one of the listed schemes. |
| `email` | Value is a syntactically valid email address. |
| `port` | Value is a canonical integer port from `1` to `65535`. |
| `json` | Value parses as valid JSON. |
| `json(object)` | Value parses as a JSON object. |
| `json(array)` | Value parses as a JSON array. |
| `hostname` / `host` | Value is a DNS hostname, `localhost`, or IP host. |
| `ip` | Value is an IPv4 or IPv6 address. |
| `ip(v4)` / `ip(v6)` | Value is an address of the requested IP version. |
| `uuid` | Value is a standard RFC UUID. |
| `duration` | Value uses a duration unit such as `500ms`, `30s`, `5m`, `2h`, or `7d`. |
| `semver` | Value is a valid semantic version. |
| `base64` | Value is valid standard or URL-safe base64. |
| `hex` | Value is a hexadecimal token. |
| `enum(a,b,c)` | Value matches one of the listed options exactly. |
| `enum-i(a,b,c)` | Value matches one of the listed options case-insensitively. |

Database connection strings should normally use `uri` rather than `url`:
`url` intentionally accepts only HTTP(S), while `uri` accepts schemes such as
`postgresql`, `mysql`, `mongodb+srv`, `redis`, and `sqlite`:

```text
DATABASE_URL:uri(postgres,postgresql):required:Postgres connection
REDIS_URL:uri(redis,rediss):optional:Redis connection
```

## Custom types

Applications can register lowercase custom type names with `customTypes`. A
validator returns `true` (or `{ valid: true }`) for success, or `false`, a
string reason, or `{ reason }` for failure. Do not include the input value in a
custom reason; envguard redacts exact input occurrences, but avoiding them is
safer.

```js
const {
  parseSchemaContent,
  validate,
  coerceEnv,
  generateTypes,
  generateExample
} = require('@virajshoor/envguard');

const customTypes = {
  'cloud-region': {
    validate(value) {
      return /^[a-z]+-[a-z]+-\d$/.test(value) || 'Expected a cloud region such as us-east-1';
    },
    coerce(value) {
      return value.toLowerCase();
    },
    tsType: 'string',
    example: 'us-east-1'
  }
};

const schema = parseSchemaContent(
  'REGION:cloud-region:required:Deployment region\n',
  { customTypes }
);
const results = validate({ REGION: 'us-east-1' }, schema, { customTypes });
const config = coerceEnv({ REGION: 'us-east-1' }, schema, { customTypes });
const types = generateTypes(schema, { customTypes });
const example = generateExample(schema, { customTypes });
```

A bare function can be used instead of the object form when only validation is
needed. `coerce` receives the raw string and type arguments and returns the
runtime value. `tsType` is used in generated TypeScript, while `example` is an
explicitly safe placeholder used by `generateExample`; never put a real credential
in either field.

Custom type names must start with a lowercase letter and may contain lowercase
letters, numbers, hyphens, and underscores. Pass the same `customTypes` map to
schema parsing, validation, coercion, and generation.

## Modifiers

| Modifier | Meaning |
| --- | --- |
| `default=value` | Documents an application-level default and validates that default. |
| `allow-empty` | Explicitly permits a present blank value. |
| `deprecated` | Emits a warning when the key is still set. |
| `deprecated=reason` | Emits a deprecation warning with a custom reason. |
| `min-length=N` | Requires values and defaults to have at least `N` characters. |
| `max-length=N` | Requires values and defaults to have at most `N` characters. |
| `sensitive` | Marks a custom key as sensitive for secret hygiene and redaction decisions. |

Empty values fail even for optional keys when the key is present but blank:

```env
API_KEY=
```

If blank is intentional, say so explicitly:

```text
OPTIONAL_NOTE:string:optional:Free-form note::allow-empty
```

Defaults are validated even when the corresponding env key is absent:

```text
PORT:port:required:HTTP server port:default=3000
```

## Dotenv parsing

The dotenv parser supports common `.env` syntax:

- `export KEY=value` with horizontal whitespace after `export`
- single-quoted and double-quoted values, including multiline quoted values
- inline comments outside quoted values
- LF, CRLF, and CR line endings
- `#` characters inside quoted values and unquoted fragments
- standard double-quoted escapes such as `\n`, `\r`, `\t`, `\"`, and `\\`
- a UTF-8 BOM at the start of the file

Duplicate keys, unclosed quotes, trailing garbage after a closing quote, invalid
keys, and malformed assignments fail fast with line-numbered errors. This is
intentional: silently accepting ambiguous dotenv input can hide production
misconfiguration.

## Cross-key rules

Use conditional rules to express relationships without leaving local validation.
All conditional rules require their source and target keys to be declared in the
schema.

```text
NODE_ENV:enum(development,test,production):required:Environment
SENTRY_DSN:url:optional:Sentry DSN
@require-if:NODE_ENV=production:SENTRY_DSN:SENTRY_DSN is required in production

DATABASE_URL:uri:optional:Primary database
DATABASE_SOCKET:string:optional:Database socket
@require-if-missing:DATABASE_URL:DATABASE_SOCKET:Use DATABASE_SOCKET when DATABASE_URL is absent

PASSWORD_AUTH:boolean:required:Password auth
PASSWORD:string:optional:Password
@forbidden-if:PASSWORD_AUTH=false:PASSWORD:PASSWORD must not be set when password auth is disabled
```

Additional grouping rules are available:

```text
OAUTH_CLIENT_ID:string:optional:OAuth client ID
OAUTH_CLIENT_SECRET:string:optional:OAuth client secret
@require-if-present:OAUTH_CLIENT_ID:OAUTH_CLIENT_SECRET:Client secret is required with a client ID

DATABASE_URL:uri:optional:Database URL
DATABASE_SOCKET:string:optional:Database socket
@mutually-exclusive:DATABASE_URL:DATABASE_SOCKET:Use either a URL or a socket

API_KEY:string:optional:API key
OAUTH_TOKEN:string:optional:OAuth token
@require-one-of:API_KEY,OAUTH_TOKEN:Configure at least one credential
```

Boolean conditional comparisons follow boolean validation semantics, so
`PASSWORD_AUTH=False` and `PASSWORD_AUTH=false` are treated consistently.

## Regex patterns and trust boundary

A rule may add a regular expression after type validation:

```text
NODE_ENV:string:required:Environment:/^(development|test|production)$/
SLUG:string:required:URL slug:/^[a-z0-9-]+$/
```

Regexes are schema-author supplied code-like input. Do not copy schemas from
untrusted sources without review. Envguard bounds pattern length and handles
regex compilation failures cleanly, but it does not attempt to prove arbitrary
regexes free of catastrophic backtracking. Treat `.env.schema` as trusted local
configuration, just like a test script or lint configuration.

Stateful `g` and `y` regex behavior is normalized during validation so repeated
checks are deterministic.

## Strict mode, output formats, and JSON safety

Strict mode fails when env keys are not declared in the schema:

```bash
envguard check --strict
```

Choose output for the consuming tool:

```bash
envguard check --format table
envguard check --format compact
envguard check --format github
envguard check --format sarif
envguard check --json
```

JSON output has this shape:

```json
{
  "valid": false,
  "summary": {
    "passed": 0,
    "warnings": 0,
    "failed": 1,
    "total": 1
  },
  "results": [
    {
      "key": "PORT",
      "type": "port",
      "required": true,
      "pass": false,
      "severity": "error",
      "reason": "Expected a port between 1 and 65535",
      "code": "INVALID_TYPE"
    }
  ]
}
```

The reporter deliberately omits `value` properties. Operational errors in JSON
mode use a stable envelope:

```json
{
  "valid": false,
  "error": {
    "code": "ENV_FILE_NOT_FOUND",
    "message": "Env file not found: /path/to/.env"
  },
  "summary": {
    "passed": 0,
    "warnings": 0,
    "failed": 0,
    "total": 0
  },
  "results": []
}
```

`sarif` emits a complete SARIF 2.1.0 document and nothing else on stdout, so it
can be redirected or uploaded directly:

```bash
envguard check --format sarif > envguard.sarif
```

A minimal GitHub Code Scanning upload looks like this:

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npm install --no-save @virajshoor/envguard
- name: Validate environment
  continue-on-error: true
  run: npx envguard check --format sarif > envguard.sarif
- name: Upload SARIF
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: envguard.sarif
```

SARIF output includes schema/env locations and stable rule identifiers but never
raw environment values. All rule and result text passes through the same local
redaction pipeline as the other output formats.

Reasons, keys, types, and annotations are sanitized before terminal rendering
so schema text cannot inject ANSI/control sequences into a terminal or CI log.
Long table reasons are truncated rather than expanding without bound.

## Secret hygiene

Run optional local checks for risky-looking configuration:

```bash
envguard check --secrets
```

Warnings can identify placeholder secrets, unusually short JWT or sensitive
values, low-entropy repeated secrets, production localhost endpoints, provider
test credentials in production, plaintext private-key material, live provider
credentials in development-like environments, and production HTTP URLs on
sensitive or API-like endpoints. These are heuristics: useful guardrails, not a
replacement for a dedicated secret scanner or credential rotation process.

The live-credential heuristic recognizes common Stripe, AWS, GitHub, Slack,
Google, and SendGrid token shapes. It warns when such a credential appears while
`NODE_ENV`, `APP_ENV`, or `ENV` is `development`, `dev`, `local`, or `test`.

Warnings never print the secret value. Mark nonstandard sensitive keys with the
`sensitive` schema modifier so the checks understand local naming conventions.

## Presets

Presets are bundled starter schemas. They are copied into your project and
should be reviewed like any generated file:

```bash
envguard presets
envguard init --preset nextjs
envguard init --preset vite
envguard init --preset express
envguard init --preset prisma
envguard init --preset postgres
envguard init --preset stripe
envguard init --preset clerk
envguard init --preset authjs
envguard init --preset sentry
envguard init --preset redis
envguard init --preset aws
envguard init --preset supabase
envguard init --preset openai
```

Presets do not fetch package metadata, call provider APIs, inspect your app, or
require network access.

## Debug logging and redaction

Invalid URLs, URIs, JSON values, and regexes fail closed by default. Set
`ENVGUARD_DEBUG=1` or pass `--debug` to print internal parser diagnostics to
stderr:

```bash
ENVGUARD_DEBUG=1 envguard check
envguard check --debug
```

`DEBUG=1` is also recognized for compatibility; `ENVGUARD_DEBUG` takes
precedence. Values such as `0`, `false`, `off`, `no`, and an empty string do not
enable debug mode.

Debug output is intentionally redacted. Error fields such as Node's URL `input`
property and raw exception strings that may contain env values are not printed.
The output is limited to the error name, a safe diagnostic message, and an
optional envguard context tag.

## Programmatic API

The package root exports the public API. CommonJS is supported:

```js
const {
  parseEnvContent,
  parseSchemaContent,
  validate,
  check,
  checkFiles,
  resolveEnv,
  schemaFromEnv,
  formatResults
} = require('@virajshoor/envguard');

const env = parseEnvContent('PORT=3000\n');
const schema = parseSchemaContent('PORT:port:required:HTTP port\n');
const results = validate(env, schema, { strict: true });

console.log(formatResults(results));
```

High-level validation helpers combine the common pipeline:

```js
const { check, checkFiles } = require('@virajshoor/envguard');

const result = check(env, schema, { strict: true, secrets: true });
console.log(result.summary.valid);

// Pass one file, several layered files, or null when using processEnv.
const fileResult = checkFiles(['.env', '.env.production'], '.env.schema', {
  strict: true,
  secrets: true
});

const processResult = checkFiles(null, '.env.schema', {
  processEnv: true
});
```

`parseEnvFiles(paths, options?)` accepts a string or array and layers files in
order; later files override earlier files. Missing files throw an error with
`code: 'ENOENT'` and `filePath` identifying the missing file. `readProcessEnv()`
returns a null-prototype snapshot containing only string-valued entries from
`process.env`; pass another object as `sourceEnv` for isolated tests.

`resolveEnv(env, schema)` returns a new object with schema defaults applied to
missing keys. It does not mutate the input env object.

### Typed runtime configuration

`coerceEnv` converts validated string values according to schema types and
defaults:

```js
const { coerceEnv } = require('@virajshoor/envguard');

const config = coerceEnv(env, schema, {
  includeUnknown: false,
  customTypes
});
```

Numeric and boolean schema types become numbers and booleans, JSON becomes a
parsed object or array, enums keep their validated string values, and custom
types can provide their own `coerce` function. Schema keys absent from the input
are included only when a valid schema default supplies them; keys present with
an empty `allow-empty` value coerce to the empty string. Input objects are not
mutated. Set `includeUnknown: true` to copy undeclared input keys as strings.

For the most common application startup path, `loadEnv` validates and coerces in
one step:

```js
const { loadEnv, EnvValidationError } = require('@virajshoor/envguard');

try {
  const config = loadEnv({
    envPath: '.env', // or envPaths: ['.env', '.env.local']
    schemaPath: '.env.schema',
    processEnv: true, // process.env overrides file values
    strict: true,
    secrets: true
  });
  console.log(config.PORT); // number for PORT:port
} catch (error) {
  if (error instanceof EnvValidationError) {
    for (const failure of error.results) {
      console.error(`${failure.key}: ${failure.reason}`);
    }
    process.exit(1);
  }
  throw error;
}
```

`EnvValidationError` carries sanitized validation results rather than secret
values on `error.results`, plus the corresponding counts on `error.summary`.
Result entries expose key, code, reason, line, and severity metadata needed for
diagnostics.

`loadEnv` can also consume already-loaded inputs with `env` and `schema` object
properties. That form is useful in tests and embedded applications:

```js
const config = loadEnv({
  env: { PORT: '3000' },
  schema: parseSchemaContent('PORT:port:required:HTTP port\n'),
  processEnv: false
});
```

### Generating artifacts programmatically

```js
const {
  generateTypes,
  generateExample,
  generateDocs,
  formatSarif
} = require('@virajshoor/envguard');

const declarations = generateTypes(schema, {
  interfaceName: 'EnvConfig',
  includeProcessEnv: true,
  customTypes
});

const example = generateExample(schema);
const docs = generateDocs(schema, { title: 'Worker environment' });
const sarif = formatSarif(results, {
  envPath: '.env',
  schemaPath: '.env.schema',
  pretty: true
});
```

Generation is deterministic and local. Sensitive defaults are redacted from
examples and documentation, custom types can supply explicit safe placeholders,
and generated TypeScript uses schema descriptions as escaped JSDoc. SARIF output
is sanitized in the same way as terminal and JSON reports.

### API groups

**Parsing and schema utilities**

- `parseEnvContent(content, options?)`
- `parseEnvLines(content, options?)`
- `parseEnvFile(filePath, options?)`
- `parseEnvFiles(filePaths, options?)`
- `readProcessEnv(sourceEnv?)`
- `parseSchemaContent(content, options?)`
- `parseSchemaFile(filePath, options?)`
- `validateSchema(schema, options?)`
- `cloneSchema(schema)`
- `serializeSchema(schema)`
- `getConditions(schema)`
- `SCHEMA_CONDITIONS`
- `isValidEnvKey(key)`

**Validation**

- `validate(env, schema, options?)`
- `validateKey(env, rule, options?)`
- `checkType(value, type, options?)`
- `parseTypeSpec(type)`
- `validateTypeSpec(type)` / `validateTypeSpec(type, value, options?)`
- `check(env, schema, options?)`
- `checkFiles(envPath, schemaPath, options?)`
- `resolveEnv(env, schema)`
- `coerceEnv(env, schema, options?)`
- `loadEnv(options?)`
- `EnvValidationError`
- `SUPPORTED_TYPES`
- `RESULT_CODES`

**Type predicates**

- `isEmpty`, `isNumber`, `isInteger`, `isBoolean`, `isUrl`, `isUri`
- `isEmail`, `isPort`, `isJson`, `isHostname`, `isIp`, `isUuid`
- `isDuration`, `isSemver`, `isBase64`, `isHex`

**Reporting**

- `summarizeResults(results)`
- `sanitizeResult(result)`
- `sanitizeResults(results)`
- `formatJson(results, options?)`
- `formatJsonError(error, code?)`
- `formatResults(results, options?)`
- `formatSummary(results, options?)`
- `formatCompact(results, options?)`
- `formatGithubAnnotations(results, options?)`
- `formatSarif(results, options?)`
- `sanitizeTerminalText(text)`

**Generation and presets**

- `starterSchema()`
- `looksLikeJson(value)`
- `inferType(key, value)`
- `schemaFromEnv(env, options?)`
- `generateTypes(schema, options?)`
- `generateExample(schema, options?)`
- `generateDocs(schema, options?)`
- `presetNames()`
- `describePresets()`
- `schemaFromPreset(name)`

**Secret hygiene and debugging**

- `secretWarnings(env, options?)`
- `isDevelopmentEnv(env?)`
- `isDebugEnabled()`
- `redactError(error)`
- `debugCaught(error, context?)`

Live-development credential warnings use the stable `SECRET_LIVE_IN_DEV` result
code in their `code` property.

Subpath exports are also available for focused consumers:

```js
const { parseEnvContent } = require('@virajshoor/envguard/parser');
const { validate } = require('@virajshoor/envguard/validator');
const { formatJson } = require('@virajshoor/envguard/reporter');
const { schemaFromEnv, generateTypes } = require('@virajshoor/envguard/generator');
```

TypeScript declarations are included in `lib/index.d.ts`.

## Git hooks and pre-commit

Install this repository as a [pre-commit](https://pre-commit.com/) hook:

```yaml
repos:
  - repo: https://github.com/virajshoor/envguard
    rev: v1.6.0
    hooks:
      - id: envguard-validate-schema
      - id: envguard-check
```

`envguard-validate-schema` runs whenever a schema-shaped filename changes.
`envguard-check` runs the strict validation plus secret hygiene checks. The
hooks use the installed `envguard` executable and do not print environment
values.

Husky and lint-staged users can run the same checks without the pre-commit
framework:

```bash
npx husky init
cat > .husky/pre-commit <<'EOF'
npx lint-staged
npx envguard check --strict --secrets
EOF
```

```json
{
  "lint-staged": {
    ".env.schema*": [
      "envguard validate-schema"
    ]
  }
}
```

Keep `.env` itself out of version control. The hook validates the local file
where it exists, but CI should normally validate `.env.example`, layer committed
base files, or use `process-env` with variables configured by the CI system.

## GitHub Action

```yaml
- uses: virajshoor/envguard@v1
  with:
    env: |
      .env
      .env.production
    schema: .env.schema
    strict: 'true'
    secrets: 'true'
    format: github
    fail-on-warnings: 'true'
```

Set `process-env: 'true'` to validate environment variables already present in
the workflow runner. When both `env` and `process-env` are enabled, the files are
loaded first and process variables override them:

```yaml
- uses: virajshoor/envguard@v1
  with:
    process-env: 'true'
    schema: .env.schema
    strict: 'true'
    format: sarif
```

Inputs:

| Input | Default | Description |
| --- | --- | --- |
| `env` | empty | Env file(s) to validate. Use newline-separated paths to layer several files. When empty and `process-env` is false, `.env` is used. |
| `process-env` | `false` | Validate string-valued variables from the action process environment. |
| `schema` | `.env.schema` | Schema file. |
| `strict` | `false` | Fail on undocumented env keys. |
| `json` | `false` | Print JSON output. Kept for backward compatibility. |
| `secrets` | `false` | Enable secret hygiene warnings. |
| `format` | empty | `table`, `json`, `compact`, `github`, or `sarif`. |
| `fail-on-warnings` | `false` | Fail when warnings are present. |

Outputs:

- `valid` — whether the validation command completed successfully.
- `failed-count` — number of failing validation checks.

Boolean inputs must be exactly `true` or `false`; invalid values fail fast.
Inputs are passed to the shell through environment variables rather than being
interpolated into Bash source.

Because `envguard` has **zero runtime dependencies**, the GitHub Action runs
directly against Node.js with no `npm ci` install step — completely offline
and air-gapped out of the box.


For SARIF code scanning, prefer the CLI redirect shown in the output-formats
section so the complete document is available as a file for
`github/codeql-action/upload-sarif`. The action can also print SARIF to the step
log with `format: sarif`. In either mode validation remains single-pass: it
never prints raw environment values and never interpolates input values into
Bash source.

## Release automation

Releases are tag-triggered and use npm Trusted Publishing/OpenID Connect. The
workflow in `.github/workflows/release.yml` verifies that `vX.Y.Z` matches
`package.json`, installs pinned npm 11.21.3 for Trusted Publishing support, runs
tests, coverage, lint, smoke checks, and package dry-run checks, publishes with
`npm publish --provenance --access public`, extracts the matching `CHANGELOG.md`
section, and creates a GitHub Release.

For a fork or downstream package using the same workflow, configure the npm
package's Trusted Publisher for the GitHub repository and
`.github/workflows/release.yml` before tagging. GitHub needs `contents: write`
to create the release and `id-token: write` to mint the OIDC token used for npm
provenance. No long-lived `NPM_TOKEN` repository secret is required.

## Privacy & offline-first

`envguard` makes no outbound validation requests of any kind — no telemetry, no
update checks, no analytics, and no provider API calls. It reads and writes only
the files you point it at and works air-gapped once installed.

Generated preset schemas are bundled with the package. Secret hygiene checks are
plain local string heuristics. Human and machine-readable output intentionally
omits env values. Debug diagnostics are redacted because low-level parser errors
can otherwise embed the input being parsed.

## Why envguard?

Use `envguard` when you want a small, file-based guardrail around `.env` files
without moving all config validation into app runtime code.

| Tooling style | Best when | Tradeoff |
| --- | --- | --- |
| `envguard` | You want local/automation checks before runtime, with no framework lock-in. | Uses its own compact `.env.schema` file. |
| `dotenv-safe` | You only need required-key presence checks. | Does not provide typed validation or cross-key rules. |
| Runtime validators like `envalid` or Zod | Your app should parse and coerce env at startup. | Validation happens inside app startup, not as a separate local gate. |
| Framework-specific env systems | You are fully committed to one framework. | Less portable across tools, scripts, and services. |

## Local development

```bash
npm test
npm run test:coverage
npm run lint
npm run smoke
npm run pack:dry

node bin/envguard.js check \
  --env examples/.env.example \
  --schema examples/.env.schema.example \
  --strict \
  --secrets
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for
runtime/tooling requirements, project principles, and test guidance. Please
never include real secrets in issues, tests, fixtures, or pull requests.

## Security

See [SECURITY.md](SECURITY.md) for the reporting process, trust boundaries, and
output redaction guarantees.

## License

[GNU GPL v3](LICENSE)
