# Changelog

All notable changes to envguard will be documented here.

## Unreleased

- Added interactive `fix`, file-backed `check --watch`, strict typo suggestions and `diff --against`.
- Corrected negative-zero integer validation and empty enum TypeScript declarations.
- Split validator internals, added compiler and generated-input tests, extended CI through Node 26 and added `npm run benchmark`.
- Added migration and integration guides and moved the advanced reference to `docs/`.

## 1.6.0 - 2026-12-24

### Environment loading and schema composition

- Added `parseEnvFiles()` for repeatable, ordered `.env` layering; later files
  override earlier files while preserving duplicate-key diagnostics within each
  file.
- Added `readProcessEnv()` for safe null-prototype snapshots of string-valued
  process environment variables.
- Added `@include:./path.env.schema` schema composition with cycle detection,
  depth limits, root confinement, deterministic local-rule precedence, and a
  `resolveInclude` embedding hook.
- Added `coerceEnv()` plus high-level `loadEnv()` and `EnvValidationError` APIs
  for validated, type-coerced application configuration.
- Added custom type validators, coercers, TypeScript type mappings, and safe
  example placeholders through `customTypes`.

### Generators, reporting, and CLI

- Added `generateTypes()`, `generateExample()`, and `generateDocs()` plus the
  `envguard types`, `envguard example`, and `envguard docs` commands.
- Generated examples and documentation redact sensitive keys and never emit
  sensitive schema defaults.
- Added SARIF 2.1.0 output with `envguard check --format sarif` for GitHub Code
  Scanning and other static-analysis consumers.
- Added repeatable `--env` layering and `--process-env` validation to `check`
  and `diff`; real process variables override file values when both sources are
  enabled.
- Added live-provider-credential detection for development environments with
  the `SECRET_LIVE_IN_DEV` warning code covering Stripe, AWS, GitHub, Slack,
  Google, and SendGrid-shaped credentials.

### Automation and distribution

- Added `process-env`, multi-file `env`, and `sarif` support to the GitHub
  Action while preserving single-pass validation.
- Added pre-commit hook metadata for schema validation and strict env checks.
- Added a tag-triggered release workflow that verifies tests, coverage, lint,
  smoke behavior, and package contents before publishing with npm provenance /
  Trusted Publishing OIDC and creating a GitHub Release.
- Expanded TypeScript declarations for every v1.6.0 API.

## 1.5.0 - 2026-12-24

- Replaced `chalk` with a built-in zero-dependency ANSI color helper
  (`lib/ansi.js`) supporting `NO_COLOR`, `FORCE_COLOR`, `TERM=dumb`, and TTY
  detection, making `@virajshoor/envguard` a **zero-runtime-dependency** package.
- Removed the `npm ci --omit=dev` step from `action.yml` so the GitHub Action
  runs immediately and completely offline with zero network calls.
- Tightened OSC escape stripping in `lib/reporter.js` so separate OSC sequences
  on the same line preserve intermediate text without backtracking.
- Propagated `--no-color` globally across all CLI commands/errors and added
  injected `stream` color detection (`FORCE_COLOR`, `NO_COLOR`, TTY), sanitized
  created-path output, and single-pass GitHub Action execution.
- Replaced `c8` devDependency with built-in Node.js coverage enforcement so
  clean `npm ci` runs with zero deprecation warnings and zero vulnerabilities.

## 1.4.0 - 2026-12-24

### Security

- Fixed GitHub Action shell injection risk by passing inputs through step
  environment variables, quoting shell expansions, and strictly validating
  boolean inputs.
- Made `envguard init` use atomic exclusive creation unless `--force` is passed,
  removing the check-then-write overwrite race.
- Redacted debug logging so runtime parser errors cannot disclose raw env or
  secret values through properties such as Node's URL `input` field.
- Corrected debug boolean parsing so `DEBUG=0`, `false`, `off`, `no`, and empty
  values do not enable diagnostics; added `ENVGUARD_DEBUG` with precedence.
- Sanitized terminal control characters in human-readable output and workflow
  annotations so schema text cannot inject terminal escapes.
- Kept env values out of every reporter format by centralizing result sanitization.

### Parser and schema language

- Hardened dotenv parsing for BOMs, export whitespace, quoted and multiline
  values, inline comments, malformed assignments, duplicate keys, trailing
  garbage, unclosed quotes, and accurate line numbers.
- Reworked schema storage to avoid prototype/special-key bypasses and moved
  conditional metadata to a collision-free symbol channel.
- Added strict schema diagnostics with structured parse metadata and safe
  escaped-colon handling.
- Added schema cloning, serialization, validation, condition inspection, and
  valid-key helper APIs.
- Added `min-length`, `max-length`, and `sensitive` modifiers.
- Added `@require-if-present`, `@mutually-exclusive`, and `@require-one-of`
  conditional rules.
- Added eager type/default validation and deterministic handling of stateful
  regular expressions.

### Validator and types

- Added `uri` (with scheme constraints), `hostname`/`host`, `ip`, `uuid`,
  `duration`, `semver`, `base64`, and `hex` types.
- Added `json(object)` and `json(array)` constraints.
- Added stable machine-readable result codes and rule-kind metadata.
- Added validation options for strict-mode exceptions, empty-schema warnings,
  value omission at the source, and default resolution.
- Added high-level `check`, `checkFiles`, and `resolveEnv` programmatic APIs.
- Improved numeric, email, URL, port, boolean, range, enum, conditional, and
  special-key validation edge cases.

### Presets and secret hygiene

- Updated database presets to use URI types so real PostgreSQL, MySQL, MongoDB,
  SQLite, Prisma, Redis, and related connection strings validate correctly.
- Added `redis`, `aws`, `supabase`, and `openai` presets plus machine-readable
  preset descriptions.
- Expanded local secret hygiene warnings for low-entropy values, plaintext
  private keys, production test credentials, insecure production HTTP endpoints,
  localhost production endpoints, empty sensitive keys, and schema-sensitive
  custom keys.
- Added stable machine-readable secret warning codes and reduced overlapping or
  false-positive warnings.

### Reporter and CLI

- Added `lib/reporter.js` public helpers for summaries, sanitization, JSON,
  compact output, GitHub annotations, terminal sanitization, color control,
  failure-only output, width-aware tables, and deterministic empty output.
- Added `lib/generator.js` with reusable schema generation and richer type
  inference for UUIDs, IPs, URIs, ports, emails, URLs, booleans, numbers, and
  JSON.
- Added `lib/cli.js` with injectable stdio/cwd/env for fast in-process tests;
  `bin/envguard.js` is now a thin executable delegate.
- Added `--version`, `--force`, `--format`, `--quiet`, `--fail-on-warnings`,
  `--no-color`, `--optional`, `presets`, `validate-schema`, and `diff`.
- Added structured JSON operational-error envelopes and JSON success output for
  `init`.
- Added close-match suggestions for unknown commands and preset names.
- Added strict rejection of unsupported flags, empty option values, and extra
  positional arguments.
- Fixed warning counts in failure summaries and eliminated large-array spread
  stack-overflow risks.

### Tooling, action, and documentation

- Added `format` and `fail-on-warnings` action inputs plus `valid` and
  `failed-count` outputs.
- Added package subpath exports for parser, validator, reporter, secrets,
  presets, generator, and debug modules.
- Made lint/syntax checks dynamically cover every JavaScript file in `bin`,
  `lib`, and `test`.
- Included all `lib` and `bin` files in coverage accounting.
- Strengthened CI with enforced coverage, cross-platform smoke jobs, and an
  installed-tarball consumer test.
- Expanded TypeScript declarations and programmatic API documentation.
- Documented schema regex trust boundaries, debug redaction guarantees, privacy
  expectations, runtime/tooling version requirements, and contributor testing
  guidelines.

## 1.3.0 - 2026-06-06

- Added CI coverage for tests, lint, smoke checks, and package dry-runs.
- Added GitHub Action support for the `secrets` input.
- Added a stable package root export through `lib/index.js`.
- Added smoke and package dry-run scripts.
- Hardened schema parsing for quoted colon values and clearer regex errors.
- Added focused API, CLI, and parser tests.

## 1.2.0 - 2026-06-03

- Added schema modifiers: `default=value`, `allow-empty`, `deprecated`, and
  `deprecated=reason`.
- Added `@require-if-missing` and `@forbidden-if` schema rules.
- Added opt-in local secret hygiene warnings with `envguard check --secrets`.
- Added starter presets with `envguard init --preset`.
- Added duplicate schema key and conditional-reference validation.
- Added JSON warning counts and warning severity in machine-readable output.
- Added contributor and security documentation.

## 1.1.2 - 2026-06-02

- Improved dotenv parsing for quoted escapes, `export` lines, and Windows
  line endings.
- Fail fast on duplicate `.env` keys with a line-numbered error.

## 1.1.1 - 2026-06-02

- Tightened integer range checks and rejected inverted numeric ranges.
- Stopped reporting "optional key not set" when a conditional rule already
  failed for the same key.
- Ran the GitHub Action from the local checkout instead of `npx`.

## 1.1.0 - 2026-06-02

- Restored verbatim GPL-3.0 license text for license detection.
- Polished README ASCII banner rendering.

## 1.0.0 - 2026-06-02

- Initial release: typed `.env` validation against `.env.schema`, an
  offline-first CLI, and a single runtime dependency.
