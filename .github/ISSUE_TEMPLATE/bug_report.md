---
name: Bug report
about: Report incorrect local validation behavior
title: ''
labels: bug
assignees: ''
---

## Privacy warning

**Redact every real secret before opening this issue.** Replace tokens,
passwords, private keys, DSNs, cookies, and credentials with clearly fake
placeholder values such as `example-token` or `postgresql://user:password@localhost/db`.
Never paste production `.env` values into GitHub.

## What happened?

Describe the incorrect behavior.

## Minimal files

```env
# .env — use fake placeholder values only
```

```text
# .env.schema
```

## Command

```bash
envguard check --env .env --schema .env.schema
```

## Expected behavior

Describe what should have happened.

## Environment

- envguard version:
- Node.js version:
- Operating system:
