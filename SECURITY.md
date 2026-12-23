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
- No env values in JSON, table, compact, or GitHub annotation output.

The GitHub Action has a distinct install boundary: it may run `npm ci` to install
the action's declared runtime dependency, but validation itself remains local and
offline after installation.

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

### CLI and action input paths

CLI paths are local filesystem inputs. `envguard init` uses exclusive creation
unless `--force` is explicitly passed, avoiding check-then-write races and
accidental overwrite of existing schemas. The GitHub Action passes inputs to
Bash through environment variables and strictly validates boolean inputs rather
than interpolating them into shell source.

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
