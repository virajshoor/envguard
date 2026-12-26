# Integration recipes

Install with `npm install -D @virajshoor/envguard` for CLI use. Run commands
from the directory containing `.env.schema`. Each recipe stands alone.

## Next.js

With an existing Next.js project, generate a starting schema using
`npx envguard init --preset nextjs`. Review the rules, then check your local
files before starting the development server.

```sh
npx envguard check --env .env --env .env.local && npx next dev
```

Remove any file argument for a file you do not use. Later files override earlier
ones. This command explicitly selects files and does not emulate framework
expansion. Keep credentials out of public client variables.

## Express

Install envguard as a runtime dependency using `npm install @virajshoor/envguard`.
For a CommonJS Express app, define `PORT:port:required:HTTP port:default=3000`
in `.env.schema` and create a local `.env` file. Then use the validated port.

```js
const express = require('express');
const { loadEnv } = require('@virajshoor/envguard');
const config = loadEnv({ envPath: '.env', processEnv: true });
const app = express();
app.get('/', (_req, res) => res.send('OK'));
app.listen(config.PORT);
```

## Docker Compose

For a service that uses `env_file: .env.production`, check the same input on the
host before bringing up the stack. This checks the named file only. Compose can
apply additional overrides.

```sh
npx envguard check --env .env.production --strict --secrets &&
  docker compose --env-file .env.production up -d
```

## GitHub Actions

After installing the development dependency, commit the lockfile and save
this workflow as `.github/workflows/envguard.yml`. It validates the schema
without requiring deployment secrets.

```yaml
name: Check environment schema
on: [push, pull_request]
jobs:
  schema:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npm ci
      - run: npx envguard validate-schema
```

For a populated env file, see the [composite action](../README.md#github-action).
