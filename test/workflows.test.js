const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { makeTempDir, writeFile, runCliInProcess } = require('./helpers-v16');
const { parseEnvContent, parseSchemaContent, schemaFromEnv, generateTypes, check } = require('../lib');
const { isInteger } = require('../lib/validator');
const { suggestKey } = require('../lib/match');
const bin = require.resolve('../bin/envguard');

test('negative zero is consistently rejected while padded positive and negative integers work', () => {
  for (let n = 1; n <= 32; n++) {
    const zeros = '0'.repeat(n);
    assert.equal(isInteger('-' + zeros), false);
    assert.equal(isInteger(zeros), true);
    assert.equal(isInteger('-' + zeros + '3'), true);
  }
});

test('both generated interfaces accept empty enum values when permitted', () => {
  const schema = parseSchemaContent('MODE:enum(a,b):required:Mode::allow-empty');
  assert.ok(check({ MODE: '' }, schema).valid);
  assert.equal(generateTypes(schema).split("MODE: 'a' | 'b' | '';").length, 3);
});

test('seeded dotenv parsing and inferred schemas round trip without copying values', () => {
  let seed = 412;
  function random(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  }
  const alphabet = 'ABC0129_:# =.-/é';
  for (let i = 0; i < 150; i++) {
    const expected = Object.create(null);
    const lines = [];
    for (let j = 0; j < 12; j++) {
      const key = 'K_' + random(999) + '_' + j;
      const text = Array.from({ length: random(40) }, () => alphabet[random(alphabet.length)]).join('');
      expected[key] = [text, 'true', '0', 'https://example.org', 'a@b.co', '', 'never-copy-this'][random(7)];
      lines.push(`export ${key}="${expected[key]}" # comment`);
    }
    const env = parseEnvContent(lines.join(i % 2 ? '\n' : '\r\n'));
    assert.deepEqual(env, expected);
    const inferred = schemaFromEnv(env, { defaultRequired: i % 2 === 0 });
    assert.doesNotMatch(inferred, /never-copy-this/);
    assert.ok(check(env, parseSchemaContent(inferred), { strict: true }).valid);
  }
});

test('strict checks give unambiguous suggestions without values', t => {
  const cwd = makeTempDir(t);
  writeFile(cwd, '.env', 'DATABSE_URL=private-value');
  writeFile(cwd, '.env.schema', 'DATABASE_URL:string:required:URL');
  const result = runCliInProcess(['check', '--strict', '--json'], cwd);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /Did you mean DATABASE_URL\?/);
  assert.doesNotMatch(result.stdout, /private-value/);
  assert.equal(suggestKey('AB', ['AC']), null);
  assert.equal(suggestKey('MODE', ['NODE', 'CODE', 'MODEX']), null);
  assert.equal(suggestKey('MODE', ['NODE', 'Mode']), 'Mode');
  assert.equal(suggestKey('MODE', ['DATABASE_URL']), null);
  assert.equal(suggestKey('MODE', Array(501).fill('NODE')), null);
});

test('diff --against compares only keys after layering and preserves schema diff', t => {
  const cwd = makeTempDir(t);
  writeFile(cwd, '.env', 'B=secret\nC=secret');
  writeFile(cwd, 'base', 'A=hidden\nB=different');
  writeFile(cwd, 'override', 'A=other');
  const args = ['diff', '--against', 'base'];
  const { code, stdout } = runCliInProcess([...args, '--json'], cwd);
  assert.equal(code, 1);
  assert.doesNotMatch(stdout, /secret|hidden|different/);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.missing, ['A']);
  assert.deepEqual(report.extra, ['C']);
  assert.deepEqual(report.matched, ['B']);
  assert.equal(report.summary.againstTotal, 2);
  assert.match(runCliInProcess(args, cwd).stdout, /MISSING A\nEXTRA C\nMATCHED B/);
  assert.equal(runCliInProcess([...args, '--env', 'base', '--env', 'override'], cwd).code, 0);
  assert.equal(runCliInProcess([...args, '--schema', 'other'], cwd).code, 1);
  assert.equal(runCliInProcess(['diff', '--against', ''], cwd).code, 1);
  assert.notEqual(runCliInProcess(['diff', '--against', 'missing'], cwd).code, 0);
});

function fix(cwd, input, ...args) {
  return spawnSync(process.execPath, [bin, 'fix', ...args], { cwd, input, encoding: 'utf8', timeout: 5000 });
}

test('fix confirms, preserves comments, quotes defaults, redacts secrets and is idempotent', t => {
  const cwd = makeTempDir(t);
  const original = '# comment\r\nKEEP=unchanged';
  const file = writeFile(cwd, '.env', original);
  writeFile(cwd, '.env.schema', [
    'KEEP:string:required:Existing',
    'PORT:port:required:Port:default=3030',
    'TEXT:string:optional:Label:default="hello world"',
    'API_TOKEN:string:required:Token:default=private-value',
    'OTHER:string:required:Other::sensitive:default=private-value',
    'MODE:enum(dev,prod):required:Mode',
    'SKIP:string:optional:Skip'
  ].join('\n'));
  for (const input of ['n\n', '']) {
    const declined = fix(cwd, input);
    assert.equal(declined.status, 0, declined.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
  const result = fix(cwd, 'yes\n');
  assert.equal(result.status, 0, result.stderr);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith(original + '\r\n'));
  assert.doesNotMatch(text + result.stdout + result.stderr, /private-value|SKIP/);
  assert.doesNotMatch(text, /(?<!\r)\n/);
  assert.deepEqual({ ...parseEnvContent(text) }, {
    KEEP: 'unchanged', PORT: '3030', TEXT: 'hello world', API_TOKEN: '', OTHER: '', MODE: 'dev'
  });
  assert.match(fix(cwd, '', '--yes').stdout, /No missing/);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});

test('fix creates a private file, refuses multiple targets and leaves malformed input intact', t => {
  const cwd = makeTempDir(t);
  writeFile(cwd, 'schema', 'PORT:port:required:Port');
  const args = ['--yes', '--schema', 'schema', '--env', 'local'];
  assert.equal(fix(cwd, '', ...args).status, 0);
  const file = path.join(cwd, 'local');
  assert.match(fs.readFileSync(file, 'utf8'), /^PORT=/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.equal(fix(cwd, '', ...args, '--env', 'other').status, 1);
  fs.writeFileSync(file, 'X=1\nX=2');
  assert.notEqual(fix(cwd, '', ...args).status, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), 'X=1\nX=2');
  assert.equal(runCliInProcess(['check', '--watch', '--process-env'], cwd).code, 1);
});

test('watch handles missing files, layered edits, included schemas and atomic replacement', { timeout: 20000 }, async t => {
  const cwd = makeTempDir(t);
  writeFile(cwd, 'base', 'PORT=3000');
  writeFile(cwd, '.env.schema', '@include:./shared');
  writeFile(cwd, 'shared', 'PORT:port:required:Port');
  const child = spawn(process.execPath, [bin, 'check', '--env', 'base', '--env', 'local', '--watch', '--no-color', '--format', 'compact'], { cwd });
  const closed = once(child, 'close');
  const signal = AbortSignal.timeout(15000);
  async function expectOutput(stream, pattern) {
    t.diagnostic(`Waiting for ${pattern}`);
    let output = '';
    while (!pattern.test(output)) output += (await once(stream, 'data', { signal }))[0];
  }
  try {
    await expectOutput(child.stderr, /local/);
    writeFile(cwd, 'local', 'PORT=bad');
    await expectOutput(child.stdout, /FAIL PORT/);
    writeFile(cwd, 'shared', 'PORT:string:required:Port');
    await expectOutput(child.stdout, /PASS PORT/);
    fs.renameSync(writeFile(cwd, 'new', 'X:string:required:X'), path.join(cwd, '.env.schema'));
    await expectOutput(child.stdout, /FAIL X/);
    writeFile(cwd, 'base', 'X=ok');
    await expectOutput(child.stdout, /PASS X/);
  } finally {
    // Windows holds a directory lock while the watcher uses it as its cwd.
    child.kill();
    await closed;
  }
});

test('fix detects changes made during confirmation and refuses invalid schemas', async t => {
  const { PassThrough } = require('node:stream');
  const { fixFile } = require('../lib/fix');
  const cwd = makeTempDir(t);
  const file = writeFile(cwd, 'local', 'A=1\n');
  const stdin = new PassThrough();
  const io = { stdin, printStderr() {} };
  const schema = parseSchemaContent('PORT:port:required:Port');
  const pending = fixFile(file, schema, io, false);
  fs.writeFileSync(file, 'A=2\n');
  stdin.end('yes\n');
  await assert.rejects(pending, /changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'A=2\n');
  await assert.rejects(fixFile(file, { X: null }, io, true), /Invalid schema/);
  await assert.rejects(fixFile(cwd, schema, io, true), /EISDIR|EPERM|EACCES/);
});

test('README demo produces the advertised typo hint and passing check', t => {
  const cwd = makeTempDir(t);
  writeFile(cwd, '.env.schema', 'PORT:port:required:HTTP port');
  writeFile(cwd, '.env', 'PROT=3000');
  const args = ['check', '--strict', '--format', 'compact'];
  assert.match(runCliInProcess(args, cwd).stdout, /Did you mean PORT\?/);
  writeFile(cwd, '.env', 'PORT=3000');
  assert.match(runCliInProcess(args, cwd).stdout, /PASS PORT \(port\): OK/);
});

test('benchmark runs all documented sizes and checks every result', () => {
  const result = spawnSync(process.execPath, [require.resolve('../scripts/benchmark')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  for (const size of [100, 1000, 10000]) assert.match(result.stdout, new RegExp('^' + size + ' keys:', 'm'));
});
