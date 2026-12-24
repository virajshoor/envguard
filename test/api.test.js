const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const envguard = require('..');

test('package root exports the public programmatic API', () => {
  assert.equal(typeof envguard.parseEnvContent, 'function');
  assert.equal(typeof envguard.parseSchemaContent, 'function');
  assert.equal(typeof envguard.validate, 'function');
  assert.equal(typeof envguard.validateDefault, 'function');
  assert.equal(typeof envguard.checkType, 'function');
  assert.equal(typeof envguard.secretWarnings, 'function');
  assert.equal(typeof envguard.schemaFromPreset, 'function');
  assert.equal(typeof envguard.presetNames, 'function');
  assert.equal(typeof envguard.formatResults, 'function');
  assert.equal(typeof envguard.check, 'function');
  assert.equal(typeof envguard.checkFiles, 'function');
  assert.equal(typeof envguard.resolveEnv, 'function');
  assert.equal(typeof envguard.validateSchema, 'function');
  assert.equal(typeof envguard.cloneSchema, 'function');
  assert.equal(typeof envguard.serializeSchema, 'function');
  assert.equal(typeof envguard.getConditions, 'function');
  assert.equal(typeof envguard.summarizeResults, 'function');
  assert.equal(typeof envguard.sanitizeResult, 'function');
  assert.equal(typeof envguard.sanitizeResults, 'function');
  assert.equal(typeof envguard.formatJson, 'function');
  assert.equal(typeof envguard.formatJsonError, 'function');
  assert.equal(typeof envguard.formatCompact, 'function');
  assert.equal(typeof envguard.formatGithubAnnotations, 'function');
  assert.equal(typeof envguard.sanitizeTerminalText, 'function');
  assert.equal(typeof envguard.starterSchema, 'function');
  assert.equal(typeof envguard.inferType, 'function');
  assert.equal(typeof envguard.schemaFromEnv, 'function');
  assert.equal(typeof envguard.isDebugEnabled, 'function');
  assert.equal(typeof envguard.redactError, 'function');
  assert.equal(typeof envguard.SCHEMA_CONDITIONS, 'symbol');
});

test('package root can parse and validate an env schema pair', () => {
  const env = envguard.parseEnvContent('PORT=3000');
  const schema = envguard.parseSchemaContent('PORT:port:required:HTTP port');
  const [result] = envguard.validate(env, schema);

  assert.equal(result.pass, true);
});

test('high-level check and checkFiles compose validation, secrets, summary, and redaction', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-api-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const envPath = path.join(dir, '.env');
  const schemaPath = path.join(dir, '.env.schema');
  fs.writeFileSync(envPath, 'NODE_ENV=production\nJWT_SECRET=short\n', 'utf8');
  fs.writeFileSync(schemaPath, 'NODE_ENV:enum(development,production):required:Env\nJWT_SECRET:string:required:Secret\n', 'utf8');

  const warnOk = envguard.checkFiles(envPath, schemaPath, { secrets: true });
  assert.equal(warnOk.valid, true);
  assert.equal(warnOk.summary.warnings >= 1, true);
  assert.equal(warnOk.results.every((r) => !Object.prototype.hasOwnProperty.call(r, 'value')), true);

  const failOnWarn = envguard.checkFiles(envPath, schemaPath, { secrets: true, failOnWarnings: true });
  assert.equal(failOnWarn.valid, false);
  assert.equal(failOnWarn.summary.valid, false);
});

test('TypeScript declaration file declares every runtime export accurately and resolves all subpaths', () => {
  const dts = fs.readFileSync(path.join(__dirname, '..', 'lib', 'index.d.ts'), 'utf8');
  const declared = new Set();
  const declPattern = /export\s+(?:function|const|class)\s+([A-Za-z0-9_]+)/g;
  let match;
  while ((match = declPattern.exec(dts)) !== null) {
    declared.add(match[1]);
  }

  const runtimeKeys = Object.keys(envguard);
  for (const key of runtimeKeys) {
    assert.equal(declared.has(key), true, `Runtime export "${key}" is missing from lib/index.d.ts`);
  }
  for (const key of declared) {
    assert.equal(Object.prototype.hasOwnProperty.call(envguard, key), true, `Declared export "${key}" is missing at runtime`);
  }

  const pkg = require('../package.json');
  assert.equal(pkg.dependencies, undefined, 'envguard must have zero runtime dependencies');

  // Self-referencing package subpath imports (Node >= 18)
  const subpaths = [
    '@virajshoor/envguard',
    '@virajshoor/envguard/parser',
    '@virajshoor/envguard/validator',
    '@virajshoor/envguard/reporter',
    '@virajshoor/envguard/secrets',
    '@virajshoor/envguard/presets',
    '@virajshoor/envguard/generator',
    '@virajshoor/envguard/debug'
  ];
  for (const specifier of subpaths) {
    const mod = require(specifier);
    assert.equal(typeof mod, 'object');
    assert.equal(Object.keys(mod).length > 0, true, `Subpath ${specifier} exported nothing`);
  }
});

test('TypeScript consumer compiles cleanly with --strict --module node16 when tsc is available', (t) => {
  const tscCheck = spawnSync('tsc', ['--version'], { encoding: 'utf8' });
  if (tscCheck.status !== 0) {
    t.skip('tsc is not installed in PATH');
    return;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-ts-consumer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const pkgLink = path.join(dir, 'node_modules', '@virajshoor');
  fs.mkdirSync(pkgLink, { recursive: true });
  fs.symlinkSync(path.join(__dirname, '..'), path.join(pkgLink, 'envguard'), 'dir');

  fs.writeFileSync(path.join(dir, 'consumer.ts'), [
    "import { check, formatJson, formatResults, parseEnvContent, parseSchemaContent, parseTypeSpec, SCHEMA_CONDITIONS } from '@virajshoor/envguard';",
    "import { parseEnvContent as parseFromSubpath } from '@virajshoor/envguard/parser';",
    "import { isUri } from '@virajshoor/envguard/validator';",
    '',
    'const env = parseEnvContent("PORT=3000\\n");',
    'const env2 = parseFromSubpath("PORT=3000\\n");',
    'const schema = parseSchemaContent("PORT:port:required:Port\\n");',
    'const conds = schema[SCHEMA_CONDITIONS];',
    'const report = check(env, schema, { strict: true, failOnWarnings: true });',
    'const kind = report.results[0]?.ruleKind;',
    'const json = formatJson(report.results, { failOnWarnings: true });',
    'const table = formatResults(report.results, { env: { NO_COLOR: "1" }, stream: { isTTY: true }, color: false });',
    'const spec = parseTypeSpec("integer(1,5)");',
    '// @ts-expect-error args is readonly',
    'spec.args.push("6");',
    'void [env2, conds, kind, json, table, isUri("postgresql://localhost/db")];',
    ''
  ].join('\n'), 'utf8');

  const compile = spawnSync('tsc', [
    '--strict',
    '--noEmit',
    '--module',
    'node16',
    '--moduleResolution',
    'node16',
    path.join(dir, 'consumer.ts')
  ], { cwd: dir, encoding: 'utf8' });

  assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
});

test('native Node ESM named imports work for root package and subpaths at runtime', () => {
  const esmScript = [
    "import assert from 'node:assert/strict';",
    "import { check, parseEnvContent, parseSchemaContent, formatJson, formatResults, summarizeResults, sanitizeResult, sanitizeResults, formatJsonError, formatSummary, formatCompact, formatGithubAnnotations, sanitizeTerminalText, validate } from '@virajshoor/envguard';",
    "import { parseEnvContent as parseSub } from '@virajshoor/envguard/parser';",
    "import { isUri } from '@virajshoor/envguard/validator';",
    'const env = parseEnvContent("PORT=3000\\n");',
    'const envSub = parseSub("PORT=3000\\n");',
    'const schema = parseSchemaContent("PORT:port:required:Port\\n");',
    'const report = check(env, schema, { strict: true });',
    'assert.equal(report.valid, true);',
    'assert.equal(envSub.PORT, "3000");',
    'assert.equal(isUri("postgresql://localhost/db"), true);',
    'assert.equal(JSON.parse(formatJson(report.results)).valid, true);',
    'assert.equal(typeof formatResults(report.results, { color: false }), "string");',
    'assert.equal(typeof summarizeResults(report.results).total, "number");',
    'assert.equal(typeof sanitizeResult(report.results[0]).reason, "string");',
    'assert.equal(Array.isArray(sanitizeResults(report.results)), true);',
    'assert.equal(typeof formatJsonError(new Error("boom")), "string");',
    'assert.equal(typeof formatSummary(report.results, { color: false }), "string");',
    'assert.equal(typeof formatCompact(report.results), "string");',
    'assert.equal(typeof formatGithubAnnotations(report.results), "string");',
    'assert.equal(sanitizeTerminalText("ok"), "ok");',
    'assert.equal(validate(env, schema)[0].pass, true);'
  ].join('\n');

  const run = spawnSync(process.execPath, ['--input-type=module', '-e', esmScript], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8'
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});
