const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCli } = require('../lib/cli');

// Drives lib/cli.js directly (no bin, no subprocess) with fully injected IO.
function exec(argv, cwd) {
  const stdout = [];
  const stderr = [];
  const code = runCli(argv, { stdout, stderr, cwd, env: {} });
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
}

function createProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-errors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, content) => {
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
  };
  return {
    dir,
    envPath: write('.env', 'PORT=3000\n'),
    brokenEnvPath: write('.env.broken', 'NOT_AN_ASSIGNMENT\n'),
    schemaPath: write('.env.schema', 'PORT:port:required:Port\n'),
    brokenSchemaPath: write('.env.broken.schema', 'BAD_LINE\n'),
    missingEnv: path.join(dir, 'missing.env'),
    missingSchema: path.join(dir, 'missing.schema')
  };
}

function parseErrorEnvelope(stdout) {
  const payload = JSON.parse(stdout);
  assert.equal(payload.valid, false);
  assert.deepEqual(payload.summary, { passed: 0, warnings: 0, failed: 0, total: 0 });
  assert.deepEqual(payload.results, []);
  return payload.error;
}

test('missing env and schema files are translated into ENV_FILE_NOT_FOUND and SCHEMA_FILE_NOT_FOUND for every command', (t) => {
  const project = createProject(t);
  const { envPath, schemaPath, missingEnv, missingSchema, dir } = project;
  const run = (argv) => exec(argv, dir);

  // check: the env error is reported bare; the schema error adds a remediation hint.
  const checkEnv = run(['check', '--env', missingEnv, '--schema', schemaPath]);
  assert.equal(checkEnv.code, 1);
  assert.equal(checkEnv.stdout, '');
  assert.equal(checkEnv.stderr, `Env file not found: ${missingEnv}\n`);
  const checkSchema = run(['check', '--env', envPath, '--schema', missingSchema]);
  assert.equal(checkSchema.code, 1);
  assert.equal(checkSchema.stdout, '');
  assert.equal(checkSchema.stderr, `Schema file not found: ${missingSchema}\nRun \`envguard init\` to create a starter schema.\n`);

  // diff: both errors are prefixed with the command name and carry no hint.
  const diffEnv = run(['diff', '--env', missingEnv, '--schema', schemaPath]);
  assert.equal(diffEnv.code, 1);
  assert.equal(diffEnv.stderr, `Diff failed: Env file not found: ${missingEnv}\n`);
  const diffSchema = run(['diff', '--env', envPath, '--schema', missingSchema]);
  assert.equal(diffSchema.code, 1);
  assert.equal(diffSchema.stdout, '');
  assert.equal(diffSchema.stderr, `Diff failed: Schema file not found: ${missingSchema}\n`);

  // validate-schema
  const validateSchema = run(['validate-schema', '--schema', missingSchema]);
  assert.equal(validateSchema.code, 1);
  assert.equal(validateSchema.stdout, '');
  assert.equal(validateSchema.stderr, `Schema validation failed: Schema file not found: ${missingSchema}\n`);

  // init --from: the missing source is reported bare and no schema is left behind.
  const newSchema = path.join(dir, 'from-missing.schema');
  const initFrom = run(['init', '--from', missingEnv, '--schema', newSchema]);
  assert.equal(initFrom.code, 1);
  assert.equal(initFrom.stdout, '');
  assert.equal(initFrom.stderr, `Env file not found: ${missingEnv}\n`);
  assert.equal(fs.existsSync(newSchema), false, 'a failed init --from must not create the schema');

  // The same failures as JSON envelopes on stdout, with nothing on stderr (and no hint).
  const expectations = [
    [['check', '--env', missingEnv, '--schema', schemaPath, '--json'], 'ENV_FILE_NOT_FOUND', `Env file not found: ${missingEnv}`],
    [['check', '--env', envPath, '--schema', missingSchema, '--json'], 'SCHEMA_FILE_NOT_FOUND', `Schema file not found: ${missingSchema}`],
    [['diff', '--env', missingEnv, '--schema', schemaPath, '--json'], 'ENV_FILE_NOT_FOUND', `Env file not found: ${missingEnv}`],
    [['diff', '--env', envPath, '--schema', missingSchema, '--json'], 'SCHEMA_FILE_NOT_FOUND', `Schema file not found: ${missingSchema}`],
    [['validate-schema', '--schema', missingSchema, '--json'], 'SCHEMA_FILE_NOT_FOUND', `Schema file not found: ${missingSchema}`],
    [['init', '--from', missingEnv, '--schema', path.join(dir, 'json-missing.schema'), '--json'], 'ENV_FILE_NOT_FOUND', `Env file not found: ${missingEnv}`]
  ];
  for (const [argv, code, message] of expectations) {
    const result = run(argv);
    assert.equal(result.code, 1, JSON.stringify(argv));
    assert.equal(result.stderr, '', JSON.stringify(argv));
    assert.deepEqual(parseErrorEnvelope(result.stdout), { code, message });
  }
  assert.equal(fs.existsSync(path.join(dir, 'json-missing.schema')), false);
});

test('default paths are resolved against the injected cwd and reported as absolute paths', (t) => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-defaults-'));
  t.after(() => fs.rmSync(emptyDir, { recursive: true, force: true }));

  const noEnv = exec(['check'], emptyDir);
  assert.equal(noEnv.code, 1);
  assert.equal(noEnv.stderr, `Env file not found: ${path.join(emptyDir, '.env')}\n`);

  fs.writeFileSync(path.join(emptyDir, '.env'), 'PORT=3000\n', 'utf8');
  const noSchema = exec(['check'], emptyDir);
  assert.equal(noSchema.code, 1);
  assert.equal(noSchema.stderr, `Schema file not found: ${path.join(emptyDir, '.env.schema')}\nRun \`envguard init\` to create a starter schema.\n`);

  const noSchemaDiff = exec(['diff'], emptyDir);
  assert.equal(noSchemaDiff.stderr, `Diff failed: Schema file not found: ${path.join(emptyDir, '.env.schema')}\n`);

  const noSchemaValidate = exec(['validate-schema'], emptyDir);
  assert.equal(noSchemaValidate.stderr, `Schema validation failed: Schema file not found: ${path.join(emptyDir, '.env.schema')}\n`);

  // Relative paths passed explicitly are resolved against the injected cwd, not process.cwd().
  const relative = exec(['check', '--env', '.env', '--schema', 'relative.schema'], emptyDir);
  assert.equal(relative.stderr, `Schema file not found: ${path.join(emptyDir, 'relative.schema')}\nRun \`envguard init\` to create a starter schema.\n`);

  // init writes to <cwd>/.env.schema by default and reports the absolute path.
  const init = exec(['init'], emptyDir);
  assert.equal(init.code, 0);
  assert.equal(init.stdout, `Created ${path.join(emptyDir, '.env.schema')}\n`);
  assert.equal(fs.existsSync(path.join(emptyDir, '.env.schema')), true);

  const initRelative = exec(['init', '--schema', 'nested/relative.schema'], emptyDir);
  assert.equal(initRelative.code, 1);
  assert.match(initRelative.stderr, /^Could not create schema: /);
});

test('init --from reports a bare not-found error while a readable source creates the schema', (t) => {
  const project = createProject(t);
  const { envPath, missingEnv, dir } = project;
  const schemaPath = path.join(dir, 'generated.schema');

  const created = exec(['init', '--from', envPath, '--schema', 'generated.schema'], dir);
  assert.equal(created.code, 0);
  assert.equal(created.stderr, '');
  assert.equal(created.stdout, `Created ${schemaPath}\n`);
  assert.match(fs.readFileSync(schemaPath, 'utf8'), /PORT:port:required:Inferred from env file/);

  // Re-running over the existing schema fails without touching the file.
  const duplicate = exec(['init', '--from', missingEnv, '--schema', 'generated.schema', '--force'], dir);
  assert.equal(duplicate.code, 1);
  assert.equal(duplicate.stderr, `Env file not found: ${missingEnv}\n`);
  assert.match(fs.readFileSync(schemaPath, 'utf8'), /PORT:port:required:Inferred from env file/);
});

test('non-ENOENT parse errors keep their own codes and a command-specific human prefix', (t) => {
  const project = createProject(t);
  const { envPath, brokenEnvPath, schemaPath, brokenSchemaPath, dir } = project;
  const run = (argv) => exec(argv, dir);
  const envMessage = 'Invalid .env line 1: expected KEY=value';

  // check
  const checkEnv = run(['check', '--env', brokenEnvPath, '--schema', schemaPath]);
  assert.equal(checkEnv.code, 1);
  assert.equal(checkEnv.stderr, `Validation failed: ${envMessage}\n`);
  const checkSchema = run(['check', '--env', envPath, '--schema', brokenSchemaPath]);
  assert.equal(checkSchema.code, 1);
  assert.equal(checkSchema.stdout, '');
  assert.match(checkSchema.stderr, /^Validation failed: Invalid schema line 1: /);

  // diff
  const diffEnv = run(['diff', '--env', brokenEnvPath, '--schema', schemaPath]);
  assert.equal(diffEnv.code, 1);
  assert.equal(diffEnv.stderr, `Diff failed: ${envMessage}\n`);
  const diffSchema = run(['diff', '--env', envPath, '--schema', brokenSchemaPath]);
  assert.equal(diffSchema.code, 1);
  assert.match(diffSchema.stderr, /^Diff failed: Invalid schema line 1: /);

  // validate-schema
  const validate = run(['validate-schema', '--schema', brokenSchemaPath]);
  assert.equal(validate.code, 1);
  assert.equal(validate.stdout, '');
  assert.match(validate.stderr, /^Schema validation failed: Invalid schema line 1: /);

  // init --from: no human prefix, and the target schema is not created on failure.
  const target = path.join(dir, 'never-created.schema');
  const initFrom = run(['init', '--from', brokenEnvPath, '--schema', target]);
  assert.equal(initFrom.code, 1);
  assert.equal(initFrom.stderr, `${envMessage}\n`);
  assert.equal(fs.existsSync(target), false);

  // JSON envelopes expose the parser's own code and line number.
  const cases = [
    [['check', '--env', brokenEnvPath, '--schema', schemaPath, '--json'], 'ENV_PARSE_ERROR', envMessage, 1],
    [['check', '--env', envPath, '--schema', brokenSchemaPath, '--json'], 'SCHEMA_PARSE_ERROR', 'Invalid schema line 1: expected KEY:type:required|optional[:description][:/pattern/][:modifier]', 1],
    [['diff', '--env', brokenEnvPath, '--schema', schemaPath, '--json'], 'ENV_PARSE_ERROR', envMessage, 1],
    [['diff', '--env', envPath, '--schema', brokenSchemaPath, '--json'], 'SCHEMA_PARSE_ERROR', undefined, 1],
    [['validate-schema', '--schema', brokenSchemaPath, '--json'], 'SCHEMA_PARSE_ERROR', undefined, 1],
    [['init', '--from', brokenEnvPath, '--schema', path.join(dir, 'json-never.schema'), '--json'], 'ENV_PARSE_ERROR', envMessage, 1]
  ];
  for (const [argv, code, message, line] of cases) {
    const result = run(argv);
    assert.equal(result.code, 1, JSON.stringify(argv));
    assert.equal(result.stderr, '', JSON.stringify(argv));
    const error = parseErrorEnvelope(result.stdout);
    assert.equal(error.code, code, JSON.stringify(argv));
    assert.equal(error.line, line, JSON.stringify(argv));
    if (message !== undefined) {
      assert.equal(error.message, message, JSON.stringify(argv));
    }
  }
  assert.equal(fs.existsSync(path.join(dir, 'json-never.schema')), false);
});

test('filesystem failures other than ENOENT are passed through with their original code instead of "not found"', (t) => {
  const project = createProject(t);
  const { envPath, schemaPath, dir } = project;
  const run = (argv) => exec(argv, dir);
  // Reading a directory fails on every platform with a non-ENOENT error.
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);

  const checkEnv = run(['check', '--env', dataDir, '--schema', schemaPath, '--json']);
  assert.equal(checkEnv.code, 1);
  const envError = parseErrorEnvelope(checkEnv.stdout);
  assert.notEqual(envError.code, 'ENV_FILE_NOT_FOUND');
  if (process.platform !== 'win32') {
    assert.equal(envError.code, 'EISDIR');
  }
  assert.match(envError.message, /^Unable to read \.env file at .*: EISDIR: illegal operation on a directory, read$/);

  const checkHuman = run(['check', '--env', dataDir, '--schema', schemaPath]);
  assert.equal(checkHuman.code, 1);
  assert.match(checkHuman.stderr, /^Validation failed: Unable to read \.env file at /);
  assert.equal(checkHuman.stderr.includes('Env file not found'), false);

  const schemaJson = run(['validate-schema', '--schema', dataDir, '--json']);
  const schemaError = parseErrorEnvelope(schemaJson.stdout);
  assert.notEqual(schemaError.code, 'SCHEMA_FILE_NOT_FOUND');
  assert.match(schemaError.message, /^Unable to read \.env\.schema file at /);

  const schemaHuman = run(['diff', '--env', envPath, '--schema', dataDir]);
  assert.equal(schemaHuman.code, 1);
  assert.match(schemaHuman.stderr, /^Diff failed: Unable to read \.env\.schema file at /);

  const target = path.join(dir, 'from-dir.schema');
  const initFrom = run(['init', '--from', dataDir, '--schema', target, '--json']);
  assert.equal(initFrom.code, 1);
  assert.match(parseErrorEnvelope(initFrom.stdout).message, /^Unable to read \.env file at /);
  assert.equal(fs.existsSync(target), false);
});

test('every command that reports errors accepts --no-color and never leaks a raw path with control characters', (t) => {
  const project = createProject(t);
  const { schemaPath, dir } = project;
  const missing = path.join(dir, 'evil\x1b[31m\r.schema');
  const sgrPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
  const sanitize = (text) => text.replace(sgrPattern, '');

  const envPath = path.join(dir, '.env');
  for (const [argv, prefix] of [
    [['check', '--env', envPath, '--schema', missing, '--no-color'], 'Schema file not found'],
    [['diff', '--env', envPath, '--schema', missing, '--no-color'], 'Diff failed: Schema file not found'],
    [['validate-schema', '--schema', missing, '--no-color'], 'Schema validation failed: Schema file not found']
  ]) {
    const result = exec(argv, dir);
    assert.equal(result.code, 1, JSON.stringify(argv));
    assert.equal(result.stdout, '', JSON.stringify(argv));
    assert.equal(result.stderr.includes('\x1b'), false, JSON.stringify(argv));
    assert.equal(result.stderr.includes('\r'), false, JSON.stringify(argv));
    assert.match(sanitize(result.stderr), new RegExp(`^${prefix}: .*evil\\\\r\\.schema`));
  }

  // An existing schema keeps working when --no-color is combined with a successful command.
  const ok = exec(['validate-schema', '--schema', schemaPath, '--no-color'], dir);
  assert.equal(ok.code, 0);
  assert.equal(ok.stdout, 'Schema is valid.\n');
});
