const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  parseEnvFiles,
  readProcessEnv
} = require('../lib/parser');
const { makeTempDir, writeFile, runCliInProcess } = require('./helpers-v16');

test('parseEnvFiles accepts one path and layers arrays with later files winning', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-basic-');
  const base = writeFile(dir, 'base.env', 'PORT=3000\nHOST=base\nBASE_ONLY=1\nSHARED=base\n');
  const override = writeFile(dir, 'nested/override.env', 'HOST=override\nSHARED=override\nOVERRIDE_ONLY=2\n');

  const single = parseEnvFiles(base);
  assert.equal(Object.getPrototypeOf(single), null);
  assert.equal(single.PORT, '3000');
  assert.equal(single.HOST, 'base');

  const layered = parseEnvFiles([base, override]);
  assert.equal(Object.getPrototypeOf(layered), null);
  assert.equal(layered.PORT, '3000');
  assert.equal(layered.HOST, 'override');
  assert.equal(layered.SHARED, 'override');
  assert.equal(layered.BASE_ONLY, '1');
  assert.equal(layered.OVERRIDE_ONLY, '2');

  const reverse = parseEnvFiles([override, base]);
  assert.equal(reverse.HOST, 'base');
  assert.equal(reverse.SHARED, 'base');
});

test('parseEnvFiles rejects intra-file duplicates unless allowDuplicates is enabled', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-duplicates-');
  const duplicate = writeFile(dir, 'duplicate.env', 'A=first\nA=second\n');
  const base = writeFile(dir, 'base.env', 'A=base\n');
  const override = writeFile(dir, 'override.env', 'A=override\n');

  assert.throws(
    () => parseEnvFiles(duplicate),
    (error) => error && error.name === 'EnvParseError' && error.line === 2 && /Duplicate \.env key/.test(error.message)
  );

  // Reusing a key across file boundaries is the point of layering and is not a duplicate error.
  assert.equal(parseEnvFiles([base, override]).A, 'override');

  const allowed = parseEnvFiles(duplicate, { allowDuplicates: true });
  assert.equal(allowed.A, 'second');
});

test('parseEnvFiles expands variables across layers, including layered self-reference', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-expansion-');
  const base = writeFile(dir, 'base.env', [
    'X=base',
    'ROOT=/srv/app',
    'CONFIG_DIR=${ROOT}/config',
    "LITERAL='${X}/literal'",
    'ESCAPED="pre\\${X}/post"',
    ''
  ].join('\n'));
  const child = writeFile(dir, 'child.env', [
    'X=${X}/child',
    'CHILD_ONLY=${CONFIG_DIR}/child',
    'ROOT=/other',
    ''
  ].join('\n'));

  const env = parseEnvFiles([base, child], { expandVariables: true });
  assert.equal(env.X, 'base/child');
  assert.equal(env.CONFIG_DIR, '/srv/app/config');
  assert.equal(env.CHILD_ONLY, '/srv/app/config/child');
  assert.equal(env.ROOT, '/other');
  assert.equal(env.LITERAL, '${X}/literal');
  assert.equal(env.ESCAPED, 'pre${X}/post');

  const singleLayer = parseEnvFiles(base, { expandVariables: true });
  assert.equal(singleLayer.X, 'base');
  assert.equal(singleLayer.CONFIG_DIR, '/srv/app/config');
});

test('parseEnvFiles expansion still rejects duplicates inside each file but permits overrides', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-expansion-duplicates-');
  const bad = writeFile(dir, 'bad.env', 'A=one\nA=${A}/two\n');
  const base = writeFile(dir, 'base.env', 'A=base\n');
  const child = writeFile(dir, 'child.env', 'A=${A}/child\n');

  assert.throws(
    () => parseEnvFiles(bad, { expandVariables: true }),
    /Duplicate \.env key on line 2: A/
  );
  assert.equal(parseEnvFiles([base, child], { expandVariables: true }).A, 'base/child');

  const allowed = writeFile(dir, 'allowed.env', 'A=one\nA=${A}/two\n');
  assert.equal(parseEnvFiles(allowed, { expandVariables: true, allowDuplicates: true }).A, 'one/two');
});

test('parseEnvFiles preserves ENOENT and filePath for missing layered files', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-missing-');
  const base = writeFile(dir, 'base.env', 'A=1\n');
  const missing = path.join(dir, 'missing.env');

  assert.throws(
    () => parseEnvFiles([base, missing]),
    (error) => error && error.code === 'ENOENT' && error.filePath === missing && /Unable to read \.env file/.test(error.message)
  );
});

test('parseEnvFiles validates input shapes and array item types', () => {
  const message = /requires a file path string or a non-empty array of file path strings/;
  for (const invalid of [undefined, null, 0, false, [], ['valid.env', 42], [null], [{}]]) {
    assert.throws(() => parseEnvFiles(invalid), TypeError, String(invalid));
    assert.throws(() => parseEnvFiles(invalid), message, String(invalid));
  }
});

test('readProcessEnv snapshots only string-valued entries into a null-prototype object', () => {
  const source = {
    STRING_KEY: 'value',
    EMPTY_KEY: '',
    NUMBER_KEY: 42,
    BOOLEAN_KEY: true,
    UNDEFINED_KEY: undefined,
    NULL_KEY: null,
    OBJECT_KEY: {}
  };

  const snapshot = readProcessEnv(source);
  assert.equal(Object.getPrototypeOf(snapshot), null);
  assert.deepEqual({ ...snapshot }, { STRING_KEY: 'value', EMPTY_KEY: '' });
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot, 'NUMBER_KEY'), false);

  assert.deepEqual({ ...readProcessEnv(null) }, {});
  assert.deepEqual({ ...readProcessEnv(false) }, {});
  assert.deepEqual({ ...readProcessEnv('not-an-object') }, {});
  assert.equal(Object.getPrototypeOf(readProcessEnv(null)), null);
});

function writeLayeringFixture(t) {
  const dir = makeTempDir(t, 'envguard-layer-cli-');
  const base = writeFile(dir, 'base.env', 'PORT=3000\nHOST=file-host\nBASE_ONLY=present\n');
  const override = writeFile(dir, 'override.env', 'PORT=4000\nOVERRIDE_ONLY=present\n');
  const schema = writeFile(dir, 'app.schema', [
    'PORT:port:required:Port',
    'HOST:string:required:Host',
    'BASE_ONLY:string:optional:Base',
    'OVERRIDE_ONLY:string:optional:Override',
    ''
  ].join('\n'));
  return { dir, base, override, schema };
}

test('CLI check supports repeatable --env files with later files overriding earlier files', (t) => {
  const fixture = writeLayeringFixture(t);
  const result = runCliInProcess([
    'check',
    '--env', fixture.base,
    '--env', fixture.override,
    '--schema', fixture.schema,
    '--strict',
    '--format', 'json'
  ], fixture.dir, { HOST: 'process-host-would-win-if-enabled' });

  assert.equal(result.code, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.valid, true);
  assert.equal(payload.summary.failed, 0);

  const reversed = runCliInProcess([
    'diff',
    '--env', fixture.override,
    '--env', fixture.base,
    '--schema', fixture.schema,
    '--json'
  ], fixture.dir, {});
  assert.equal(reversed.code, 0, reversed.stderr);
  assert.deepEqual(JSON.parse(reversed.stdout).matched.sort(), ['BASE_ONLY', 'HOST', 'OVERRIDE_ONLY', 'PORT']);
});

test('CLI check and diff can use --process-env alone without any .env file on disk', (t) => {
  const fixture = writeLayeringFixture(t);
  assert.equal(fs.existsSync(path.join(fixture.dir, '.env')), false);
  const env = {
    PORT: '5123',
    HOST: 'process-host',
    BASE_ONLY: 'present',
    OVERRIDE_ONLY: 'present'
  };

  const check = runCliInProcess(['check', '--schema', fixture.schema, '--process-env', '--format', 'json'], fixture.dir, env);
  assert.equal(check.code, 0, check.stderr || check.stdout);
  assert.equal(JSON.parse(check.stdout).valid, true);

  const diff = runCliInProcess(['diff', '--schema', fixture.schema, '--process-env', '--json'], fixture.dir, env);
  assert.equal(diff.code, 0, diff.stderr);
  const payload = JSON.parse(diff.stdout);
  assert.deepEqual(payload.missing, []);
  assert.deepEqual(payload.extra, []);
  assert.deepEqual(payload.matched, ['BASE_ONLY', 'HOST', 'OVERRIDE_ONLY', 'PORT']);
});

test('CLI process environment overrides layered env files in check and diff', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-process-precedence-');
  const envFile = writeFile(dir, 'app.env', 'MODE=file\nPORT=3000\n');
  const schema = writeFile(dir, 'app.schema', 'MODE:enum(process):required:Mode\nPORT:port:required:Port\n');

  const check = runCliInProcess([
    'check', '--env', envFile, '--process-env', '--schema', schema, '--format', 'json'
  ], dir, { MODE: 'process', PORT: '9000' });
  assert.equal(check.code, 0, check.stderr || check.stdout);
  assert.equal(JSON.parse(check.stdout).valid, true);

  const withoutProcess = runCliInProcess([
    'check', '--env', envFile, '--schema', schema, '--format', 'json'
  ], dir, { MODE: 'process', PORT: '9000' });
  assert.equal(withoutProcess.code, 1);
  assert.equal(JSON.parse(withoutProcess.stdout).valid, false);

  const diff = runCliInProcess([
    'diff', '--env', envFile, '--process-env', '--schema', schema, '--json'
  ], dir, { MODE: 'process', PORT: '9000' });
  assert.equal(diff.code, 0, diff.stderr);
  assert.deepEqual(JSON.parse(diff.stdout).matched, ['MODE', 'PORT']);
});

test('CLI rejects an empty --env path even when repeatable paths are supported', (t) => {
  const dir = makeTempDir(t, 'envguard-layer-empty-path-');
  const schema = writeFile(dir, 'app.schema', 'PORT:port:required:Port\n');
  const result = runCliInProcess(['check', '--env', '', '--schema', schema, '--json'], dir, {});

  assert.equal(result.code, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.error.code, 'INVALID_ARGUMENTS');
  assert.match(payload.error.message, /--env cannot be empty/);
});
