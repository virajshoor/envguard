# Contributing

Thanks for improving envguard. This project is intentionally small, local-first,
and dependency-light.

## Runtime and tooling versions

- **Runtime compatibility:** Node.js **18.3.0 or newer**. Runtime source must
  remain CommonJS and avoid syntax or standard-library APIs unavailable there.
- **Contributor tooling:** Node.js **18.18.0 or newer** is recommended for the
  test runner and ESLint 9; Node.js 20+ or 22+ is preferred for local development.

This distinction matters: a feature can be convenient in contributor tooling but
still needs a runtime-compatible implementation.

## Local setup

```bash
npm install
npm test
npm run lint
```

Run the CLI from a checkout:

```bash
node bin/envguard.js check \
  --env examples/.env.example \
  --schema examples/.env.schema.example \
  --strict \
  --secrets
```

Useful verification commands:

```bash
npm test              # Node test runner
npm run test:coverage # built-in Node.js coverage with enforced 95%/90%/95% thresholds
npm run lint          # ESLint plus node --check for every JS file
npm run smoke         # bundled example validation
npm run pack:dry      # inspect npm package contents
```

## Project principles

- Keep validation local. Do not add telemetry, update checks, API calls, or
  provider lookups.
- Keep secrets out of output. JSON, table, compact, annotation, summary, and
  debug output must not print env values.
- Prefer plain JavaScript and Node.js standard library APIs.
- Avoid new runtime dependencies unless they remove meaningful complexity.
- Preserve CommonJS and Node 18.3 runtime compatibility.
- Keep schema changes backward-compatible where possible.
- Treat `.env.schema` as trusted configuration and document any new trust or
  regular-expression behavior.
- Add focused tests for parser, validator, reporter, generator, and CLI behavior.

## Testing guidelines

Add both positive and negative tests for schema syntax. For CLI behavior, prefer
fast in-process tests through `runCli(argv, io)` when possible and subprocess
tests when executable behavior, exit status, or stdio flushing matters.

When testing output that may contain sensitive input:

- assert that `value` is absent, not merely redacted;
- use obviously fake fixture credentials;
- test terminal-control sanitization when user-controlled schema text is shown;
- test JSON operational-error envelopes as well as successful validation output.

For filesystem behavior, use temporary directories and test overwrite/race-sensitive
paths such as `init`, `--force`, missing files, and existing schemas.

## Pull requests

Before opening a PR:

```bash
npm test
npm run lint
npm run smoke
```

For user-facing behavior, update `README.md` and `CHANGELOG.md`. For new schema
syntax, include positive and negative tests plus documentation. For security or
privacy-sensitive behavior, update `SECURITY.md` as needed.

Never commit real secrets, even in test fixtures.
