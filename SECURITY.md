# Security Policy

## Reporting a vulnerability

Please report security issues privately by emailing the maintainer listed on the
npm package or by opening a minimal private advisory where available.

Do not include real secrets in reports. Use fake placeholder values that
reproduce the behavior. Redact tokens, passwords, private keys, DSNs, cookies,
and any production hostnames or account identifiers that are not necessary for a
minimal reproduction.

## Local-first security model

envguard is designed to validate without network access:

- No telemetry.
- No update checks.
- No analytics.
- No provider API calls.
- No env values in JSON, table, compact, GitHub annotation, SARIF, or
  generated artifact output.

Because envguard has zero runtime dependencies, the GitHub Action executes
directly with Node.js without running `npm ci` or making any network requests.

Secret hygiene checks are local string-pattern and entropy heuristics. They are
useful guardrails, not a substitute for a dedicated secret scanner, secret
manager, or credential rotation process.

## Trust boundaries

### `.env` files

`.env` files are sensitive input. Envguard reads them locally and intentionally
omits values from validation output. Secret hygiene warnings identify keys and
risk categories without printing the underlying values.

### `.env.schema` files

`.env.schema` files are trusted local configuration. Schema authors can supply
regular expressions that are evaluated against env values. Envguard validates
regex syntax, bounds pattern length, and normalizes stateful regex evaluation,
but JavaScript regular expressions are still code-like input. Do not copy schema
patterns from untrusted sources without review; pathological regexes can consume
CPU regardless of input secrecy.

Conditional schema rules and strict mode also influence validation behavior, so
review schema changes with the same care as CI or lint configuration.

Schemas can compose local fragments with `@include`. File includes are resolved
relative to their containing schema, cycle-checked, depth-limited, and can be
confined with the programmatic `rootDir` option. Treat included schemas as part
of the same trusted-input boundary and review them before use. Applications that
load schemas from outside the project should supply a restrictive `rootDir` or a
custom `resolveInclude` implementation that only serves vetted content.

### CLI and action input paths

CLI paths are local filesystem inputs. `envguard init`, `types`, `example`, and
`docs` use exclusive creation unless `--force` is explicitly passed, avoiding
check-then-write races and accidental overwrite of existing artifacts. The
GitHub Action passes inputs to Bash through environment variables and strictly
validates boolean and enum-like inputs rather than interpolating them into shell
source.

`generateExample` and `generateDocs` intentionally redact sensitive schema
defaults. Callers supplying custom type examples must treat those examples as
public documentation placeholders, never real credentials. `generateTypes`
contains key names, schema types, descriptions, enum choices, deprecation
metadata, and default-driven presence information — never runtime environment
values or schema default values.

## Debug logging redaction guarantee

Debug logging is disabled by default and can be enabled with `ENVGUARD_DEBUG=1`,
`DEBUG=1`, or `--debug`. Values such as `0`, `false`, `off`, `no`, and an empty
string do not enable it.

Parser errors from JavaScript runtimes can embed the input being parsed (for
example, Node URL errors may expose an `input` property). Envguard's debug path
redacts those details and reports only the error name, a safe diagnostic
message, and an optional envguard context tag. Raw env values, secret values,
and runtime error input properties must not be printed.

If you find a code path that leaks an env value into output or debug logs,
please treat it as a security issue and report it privately.
