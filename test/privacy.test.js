const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isDebugEnabled, redactError, debugCaught } = require('../lib/debug');
const { isUrl, isUri, isJson, validate } = require('../lib/validator');
const { parseSchemaContent } = require('../lib/parser');
const { check, checkFiles } = require('../lib/index');
const { runCli } = require('../lib/cli');

function captureStderr(fn) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(' '));
  try {
    fn();
  } finally {
    console.error = original;
  }
  return lines.join('\n');
}

function withEnv(overrides, fn) {
  const saved = new Map();
  for (const key of Object.keys(overrides)) {
    saved.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of saved.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

test('isDebugEnabled handles boolean values and ENVGUARD_DEBUG precedence (F065, I046)', () => {
  withEnv({ DEBUG: undefined, ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: '', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: '0', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: 'false', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: 'off', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: 'no', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: '1', ENVGUARD_DEBUG: undefined }, () => assert.equal(isDebugEnabled(), true));
  withEnv({ DEBUG: '1', ENVGUARD_DEBUG: '0' }, () => assert.equal(isDebugEnabled(), false));
  withEnv({ DEBUG: '0', ENVGUARD_DEBUG: '1' }, () => assert.equal(isDebugEnabled(), true));
});

test('redactError and debugCaught use allowlisted safe diagnostics for JSON, URL, and URI without leaking short or partial secrets (BUG-02)', () => {
  const shortSecret = 'ABC123';
  const longSecret = 'SUPER_SECRET_TOKEN_XYZ_987654';
  const urlErr = new TypeError(`Invalid URL: ${longSecret}`);
  urlErr.input = longSecret;

  assert.equal(redactError(urlErr, 'url'), 'TypeError: Invalid URL');
  assert.equal(redactError(urlErr, 'uri'), 'TypeError: Invalid URI');
  assert.equal(redactError(new SyntaxError(`Unexpected token 'A', "${shortSecret}" is not valid JSON`), 'json'), 'SyntaxError: Invalid JSON syntax');
  assert.equal(redactError(new SyntaxError(`Unexpected token 'A', "${shortSecret}" is not valid JSON`)), 'SyntaxError: Invalid JSON syntax');
  assert.equal(redactError('primitive-error'), 'primitive-error');
  assert.equal(redactError({ name: 'CustomErr' }), 'CustomErr: [object Object]');
  assert.equal(redactError(new Error('x'.repeat(600))).endsWith('...'), true);

  const redactedCustom = redactError(urlErr);
  assert.equal(redactedCustom.includes(longSecret), false);
  assert.match(redactedCustom, /\[redacted\]/);

  const stderr = withEnv({ ENVGUARD_DEBUG: '1', DEBUG: undefined }, () => captureStderr(() => {
    isUrl(`not-a-url-${shortSecret}`);
    isUri(`not-a-uri-${shortSecret}`);
    isJson(shortSecret);
    isJson(`{"token": ${longSecret}`);
    debugCaught(urlErr, 'custom');
  }));

  for (const leak of [shortSecret, longSecret, 'SUPER_SECR', 'token']) {
    assert.equal(stderr.includes(leak), false, `Debug output leaked fragment: ${leak}`);
  }
  assert.match(stderr, /\[envguard:debug\] url: TypeError: Invalid URL/);
  assert.match(stderr, /\[envguard:debug\] uri: TypeError: Invalid URI/);
  assert.match(stderr, /\[envguard:debug\] json: SyntaxError: Invalid JSON syntax/);
});

test('real CLI subprocess and programmatic APIs never leak short or long secrets in stdout, stderr, JSON, or inferred schemas', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-privacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const shortSecret = 'SEC987';
  const longSecret = 'ULTRA_PRIVATE_KEY_999111';
  const envPath = path.join(dir, '.env');
  const schemaPath = path.join(dir, '.env.schema');
  const inferredPath = path.join(dir, '.env.inferred.schema');

  fs.writeFileSync(envPath, [
    `API_URL=not-a-url-${shortSecret}`,
    `JSON_CFG=${shortSecret}`,
    `JSON_LONG={"k":${longSecret}`,
    `API_SECRET=${longSecret}`
  ].join('\n') + '\n', 'utf8');
  fs.writeFileSync(schemaPath, [
    'API_URL:url:required:API URL',
    'JSON_CFG:json:required:JSON config',
    'JSON_LONG:json:required:Long JSON config',
    'API_SECRET:string:required:Secret'
  ].join('\n') + '\n', 'utf8');

  const cliPath = path.join(__dirname, '..', 'bin', 'envguard.js');
  const cleanEnv = { ...process.env };
  delete cleanEnv.DEBUG;
  delete cleanEnv.ENVGUARD_DEBUG;

  const subCheck = spawnSync(process.execPath, [
    cliPath, 'check', '--env', envPath, '--schema', schemaPath, '--secrets', '--json', '--debug'
  ], { encoding: 'utf8', env: cleanEnv });
  assert.equal(subCheck.status, 1);
  const parsedJson = JSON.parse(subCheck.stdout);
  assert.equal(parsedJson.valid, false);
  assert.equal(parsedJson.summary.failed, 3);
  assert.match(subCheck.stderr, /\[envguard:debug\] json: SyntaxError: Invalid JSON syntax/);

  const stdout = [];
  const stderr = [];
  const initCode = runCli(['init', '--from', envPath, '--schema', inferredPath, '--debug'], {
    stdout,
    stderr,
    cwd: dir,
    env: {}
  });
  assert.equal(initCode, 0);

  const combined = `${subCheck.stdout}\n${subCheck.stderr}\n${stdout.join('')}\n${stderr.join('')}\n${fs.readFileSync(inferredPath, 'utf8')}`;
  for (const leak of [shortSecret, longSecret, 'ULTRA_PRIV']) {
    assert.equal(combined.includes(leak), false, `Output leaked secret fragment: ${leak}`);
  }

  const schema = parseSchemaContent('API_URL:url:required:API URL\nAPI_SECRET:string:required:Secret\n');
  const checkRes = check({ API_URL: longSecret, API_SECRET: longSecret }, schema, { secrets: true });
  assert.equal(checkRes.valid, false);
  assert.equal(JSON.stringify(checkRes).includes(longSecret), false);

  const fileRes = checkFiles(envPath, schemaPath, { secrets: true });
  assert.equal(fileRes.valid, false);
  assert.equal(JSON.stringify(fileRes).includes(shortSecret), false);
  assert.equal(JSON.stringify(fileRes).includes(longSecret), false);

  const rawNoVal = validate({ API_SECRET: longSecret }, schema, { includeValues: false });
  assert.equal(JSON.stringify(rawNoVal).includes(longSecret), false);
});

test('malformed dotenv assignments and sensitive conditional operands never disclose secrets in CLI or check() output', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-privacy-malformed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const leakedSecret = 'FAKE_SECRET_7X9Q';
  const envPath = path.join(dir, '.env');
  const schemaPath = path.join(dir, '.env.schema');
  fs.writeFileSync(envPath, `TOKEN: ${leakedSecret}==\n`, 'utf8');
  fs.writeFileSync(schemaPath, 'TOKEN:string:required:Token\n', 'utf8');

  const cliPath = path.join(__dirname, '..', 'bin', 'envguard.js');
  const res = spawnSync(process.execPath, [
    cliPath, 'check', '--env', envPath, '--schema', schemaPath, '--json'
  ], { encoding: 'utf8' });

  assert.equal(res.status, 1);
  assert.equal(res.stdout.includes(leakedSecret), false);
  assert.equal(res.stderr.includes(leakedSecret), false);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.error.code, 'ENV_PARSE_ERROR');
  assert.match(payload.error.message, /Invalid \.env key on line 1/);

  const condSchema = parseSchemaContent([
    'TOKEN:string:optional:Token::sensitive',
    'TARGET:string:optional:Target',
    `@require-if:TOKEN=${leakedSecret}:TARGET`
  ].join('\n'));
  const report = check({ TOKEN: leakedSecret }, condSchema);
  assert.equal(report.valid, false);
  assert.equal(JSON.stringify(report).includes(leakedSecret), false);
  assert.match(report.results.find((r) => r.key === 'TARGET').reason, /matches the configured condition/);
});
