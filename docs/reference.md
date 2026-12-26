# Envguard reference

[Back to the quick start](../README.md#quick-start)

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
