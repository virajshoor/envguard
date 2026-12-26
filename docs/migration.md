# Migrate from .env.example

Start with the file your team already maintains. Install envguard locally with
`npm install -D @virajshoor/envguard` and run these commands from the project root.

1. Run `npx envguard init --from .env.example`. This infers types and writes
   `.env.schema`. It leaves an existing schema alone. Use `--schema proposed.schema`
   to review a separate draft.
2. Review every inferred rule. A blank example yields `allow-empty`. Remove that
   modifier on required credentials, mark them sensitive, and check that numeric
   identifiers with leading zeros are strings. Mark genuinely optional keys optional.
3. Run `npx envguard validate-schema`, then `npx envguard diff --env .env --against .env.example`.
   A difference exits with code 1. Decide which extras belong in the schema.
4. Run `npx envguard fix` to append missing required or defaulted entries.
   Supply real secrets privately and replace any placeholders. Run
   `npx envguard check --strict --secrets` to verify the result.
5. Run `npx envguard example --out proposed.example` and review the generated
   example before replacing your old template. Optional keys may be commented
   out. Commit the schema and sanitized template. Keep real env files ignored.

For example, given this template

```dotenv
PORT=3000
API_TOKEN=
```

the reviewed schema might be

```text
PORT:port:required:HTTP port:default=3000
API_TOKEN:string:required:Service credential::sensitive:min-length=20
```

A blank token in a public template is intentional. Validate the schema in CI
and check the populated configuration where the credentials are available.
