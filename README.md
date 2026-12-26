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

## Try it in the terminal

From a clone, run this demo in a temporary directory with a POSIX shell.
It uses the local CLI so you can try unreleased features.

```sh
cli="$PWD/bin/envguard.js"
(
  cd "$(mktemp -d)" || exit 1
  printf 'PORT:port:required:HTTP port\n' > .env.schema
  printf 'PROT=3000\n' > .env
  node "$cli" check --strict --format compact
  # FAIL PROT (unknown): Unknown key not in schema. Did you mean PORT?
  printf 'PORT=3000\n' > .env
  node "$cli" check --strict --format compact
  # PASS PORT (port): OK
)
```

**New on main** — [interactive fixes](#fix), [watch mode and typo suggestions](#check),
and [file-to-file comparisons](#diff). Integer checks reject all negative-zero
spellings. Generated TypeScript now includes `''` for enums with `allow-empty`
in both `ProcessEnv` and `EnvConfig`.

[Migration from .env.example](docs/migration.md) · [Next.js, Express, Docker Compose and GitHub Actions](docs/integrations.md) · [Full reference](docs/reference.md)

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
envguard fix [--env .env] [--schema .env.schema] [--yes]
envguard init [--schema .env.schema] [--from .env | --preset name] [--force]
envguard presets [--json]
envguard validate-schema [--schema .env.schema] [--json]
envguard diff [--env .env] [--schema .env.schema | --against .env.example] [--json]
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
| `--strict` | Fail on undocumented keys and suggest a close, unambiguous missing schema key. |
| `--watch` | Run immediately and repeat after edits to env files, the schema or its includes. Stop with Ctrl+C. |
| `--secrets` | Add local secret hygiene warnings. |
| `--format <format>` | Use `table`, `json`, `compact`, `github`, or `sarif` output. |
| `--json` | Shorthand for `--format json`. |
| `--quiet`, `-q` | Suppress passing rows in human-readable output. |
| `--fail-on-warnings` | Exit non-zero when warnings are present. |
| `--no-color` | Disable ANSI colors. `NO_COLOR` is also respected. |
| `--debug` | Print redacted internal parse diagnostics to stderr. |

The exit code is `1` when any check fails. Warnings do not fail validation
unless `--fail-on-warnings` is passed. Malformed empty option values such as
`--env ""` are argument errors and exit non-zero.

```sh
envguard check --env .env --env .env.local --strict --watch
```

Watch mode polls files every 250 ms and retries after missing files appear.
It requires a file input. Process variables are a startup snapshot. Machine
formats emit one document per run, so use a single check in CI.

### `fix`

```sh
envguard fix --env .env.local
envguard check --env .env.local
```

Review the list of missing required and defaulted keys and answer `y` to append
them. Use `--yes` to skip confirmation. The command targets one file and creates
it if absent. It preserves existing values, comments and blank entries. Optional
keys without defaults are skipped. Sensitive entries are left blank, including
those with defaults. Other keys use schema defaults or example placeholders.
Replace placeholders before deployment. A successful edit does not certify that
the configuration passes validation.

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
envguard diff --env .env --against .env.example
envguard diff --env .env.example --schema .env.schema
envguard diff --env .env --env .env.production
envguard diff --process-env
envguard diff --json
```

With `--against`, the second env file supplies the expected keys in place of a
schema. Missing keys appear only in that file, extras only in the selected
environment. Values are ignored. JSON uses `summary.againstTotal` for the
reference count. Differences exit with code 1, identical key sets with 0.

In schema mode it reports declared keys missing from the selected environment, undocumented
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

## Reference guides

- [Schema syntax](docs/reference.md#the-envschema-format), [includes](docs/reference.md#schema-composition-with-include), [built-in types](docs/reference.md#supported-types) and [modifiers](docs/reference.md#modifiers)
- [Dotenv parsing](docs/reference.md#dotenv-parsing), [cross-key rules](docs/reference.md#cross-key-rules) and [regex trust boundary](docs/reference.md#regex-patterns-and-trust-boundary)
- [Output formats](docs/reference.md#strict-mode-output-formats-and-json-safety), [secret hygiene](docs/reference.md#secret-hygiene), [debugging](docs/reference.md#debug-logging-and-redaction) and [presets](docs/reference.md#presets)
- [Programmatic API](docs/reference.md#programmatic-api), [custom types](docs/reference.md#custom-types) and [release automation](docs/reference.md#release-automation)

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

| Tool | Where rules live | Typical use |
| --- | --- | --- |
| envguard | Shared `.env.schema` | Check files in CI, generate artifacts and load typed config at startup. |
| [dotenv-safe](https://github.com/rolodato/dotenv-safe) | Example env file | Ensure expected variables are present. |
| [envalid](https://github.com/af/envalid) | JavaScript or TypeScript validators | Clean and validate environment variables in an application. |
| [Zod](https://zod.dev/) | TypeScript or JavaScript schemas | Parse application data including environment objects. |

## Local development

CI runs tests on Node 18, 20, 22, 24 and 26. TypeScript is a development
dependency. The suite includes seeded parser and schema round trips, compiler
checks and live CLI tests. Validation internals live in `lib/validation/` behind
the existing validator API. Lint includes `scripts/check-syntax.js`.

The benchmark reports median parse and strict validation time over ten measured
runs for 100, 1,000 and 10,000 keys. Compare results on the same machine.


```bash
npm ci
npm test
npm run benchmark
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
