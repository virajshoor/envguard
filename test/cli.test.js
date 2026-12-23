const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cliPath = path.join(__dirname, '..', 'bin', 'envguard.js');

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    ...options
  });
}

test('prints help output', () => {
  const result = runCli(['--help']);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage/);
  assert.match(result.stdout, /--secrets/);
  assert.match(result.stdout, /--debug/);
});

test('reports missing env and schema files', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-missing-schema-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const missingEnv = runCli(['check', '--env', 'missing.env', '--schema', 'missing.schema'], { cwd: directory });
  assert.equal(missingEnv.status, 1);
  assert.match(missingEnv.stderr, /Env file not found/);

  const envPath = path.join(directory, '.env');
  fs.writeFileSync(envPath, 'PORT=3000\n', 'utf8');

  const missingSchema = runCli(['check', '--env', envPath, '--schema', path.join(directory, '.env.schema')]);
  assert.equal(missingSchema.status, 1);
  assert.match(missingSchema.stderr, /Schema file not found/);
});

test('reports unknown presets', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-preset-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const result = runCli(['init', '--preset', 'unknown', '--schema', path.join(directory, '.env.schema')]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown preset: unknown/);
});

test('runs the bundled strict secret smoke check', () => {
  const result = runCli([
    'check',
    '--env',
    path.join(__dirname, '..', 'examples', '.env.example'),
    '--schema',
    path.join(__dirname, '..', 'examples', '.env.schema.example'),
    '--strict',
    '--secrets'
  ]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Environment is valid/);
});

test('action metadata exposes the CLI secrets option', () => {
  const action = fs.readFileSync(path.join(__dirname, '..', 'action.yml'), 'utf8');

  assert.match(action, /secrets:/);
  assert.match(action, /args\+=\(--secrets\)/);
});

test('prints swallowed parse errors when --debug is set', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-debug-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const envPath = path.join(directory, '.env');
  const schemaPath = path.join(directory, '.env.schema');
  fs.writeFileSync(envPath, 'DATABASE_URL=not-a-url\n', 'utf8');
  fs.writeFileSync(schemaPath, 'DATABASE_URL:url:required:Database URL\n', 'utf8');

  const cleanEnv = { ...process.env, DEBUG: '' };
  delete cleanEnv.ENVGUARD_DEBUG;

  const silent = runCli(['check', '--env', envPath, '--schema', schemaPath], {
    env: cleanEnv
  });
  const debug = runCli(['check', '--env', envPath, '--schema', schemaPath, '--debug'], {
    env: cleanEnv
  });

  assert.equal(silent.status, 1);
  assert.equal(debug.status, 1);
  assert.equal(silent.stderr.includes('Invalid URL'), false);
  assert.match(debug.stderr, /Invalid URL/);
});
