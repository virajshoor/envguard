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

  for (const key of [
    'parseEnvFiles',
    'readProcessEnv',
    'resolveEnv',
    'coerceEnv',
    'loadEnv',
    'EnvValidationError',
    'checkFiles',
    'formatSarif',
    'generateTypes',
    'generateExample',
    'generateDocs',
    'serializeSchema',
    'cloneSchema'
  ]) {
    assert.equal(typeof envguard[key], 'function', `missing v1.6.0 export ${key}`);
  }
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


test('subpath declaration files exist and declare exactly their runtime exports', () => {
  const subpathNames = ['parser', 'validator', 'reporter', 'secrets', 'presets', 'generator', 'debug'];

  function declaredRuntimeExports(dts) {
    const declared = new Set();
    const directPattern = /export\s+(?:declare\s+)?(?:function|const|class)\s+([A-Za-z0-9_]+)/g;
    let match;
    while ((match = directPattern.exec(dts)) !== null) {
      declared.add(match[1]);
    }

    const reExportPattern = /export\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/index['"]/g;
    while ((match = reExportPattern.exec(dts)) !== null) {
      for (const part of match[1].split(',')) {
        const name = part.trim();
        if (!name || name.startsWith('type ')) continue;
        declared.add(name);
      }
    }
    return [...declared].sort();
  }

  const pkg = require('../package.json');
  for (const name of subpathNames) {
    const exportEntry = pkg.exports[`./${name}`];
    assert.equal(typeof exportEntry, 'object', `missing package exports entry for ./${name}`);
    assert.equal(exportEntry.types, `./lib/${name}.d.ts`);
    const declarationPath = path.join(__dirname, '..', 'lib', `${name}.d.ts`);
    assert.equal(fs.existsSync(declarationPath), true, `missing lib/${name}.d.ts`);

    const runtimeKeys = Object.keys(require(`../lib/${name}`)).sort();
    assert.deepEqual(declaredRuntimeExports(fs.readFileSync(declarationPath, 'utf8')), runtimeKeys, `lib/${name}.d.ts runtime exports differ from lib/${name}.js`);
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

  const pkgDir = path.join(dir, 'node_modules', '@virajshoor', 'envguard');
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'package.json'), path.join(pkgDir, 'package.json'));
  fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(pkgDir, 'lib'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'consumer.ts'), [
    "import {",
    '  check,',
    '  checkFiles,',
    '  cloneSchema,',
    '  coerceEnv,',
    '  EnvValidationError,',
    '  formatJson,',
    '  formatResults,',
    '  formatSarif,',
    '  generateDocs,',
    '  generateExample,',
    '  generateTypes,',
    '  loadEnv,',
    '  parseEnvContent,',
    '  parseEnvFiles,',
    '  parseSchemaContent,',
    '  parseTypeSpec,',
    '  readProcessEnv,',
    '  resolveEnv,',
    '  SCHEMA_CONDITIONS,',
    '  serializeSchema',
    "} from '@virajshoor/envguard';",
    "import { cloneSchema as cloneSchemaSubpath, parseEnvContent as parseFromSubpath, parseEnvFiles as parseFilesSubpath, readProcessEnv as readProcessSubpath, serializeSchema as serializeSchemaSubpath } from '@virajshoor/envguard/parser';",
    "import { coerceEnv as coerceEnvSubpath, isUri, resolveEnv as resolveEnvSubpath } from '@virajshoor/envguard/validator';",
    "import { formatSarif as formatSarifSubpath } from '@virajshoor/envguard/reporter';",
    "import { generateDocs as generateDocsSubpath, generateExample as generateExampleSubpath, generateTypes as generateTypesSubpath } from '@virajshoor/envguard/generator';",
    "import { isDevelopmentEnv, secretWarnings as secretWarningsSubpath } from '@virajshoor/envguard/secrets';",
    "import { describePresets, schemaFromPreset as schemaFromPresetSubpath } from '@virajshoor/envguard/presets';",
    "import { debugCaught, isDebugEnabled as isDebugEnabledSubpath, redactError as redactErrorSubpath } from '@virajshoor/envguard/debug';",
    '',
    'const customTypes = {',
    '  slug: {',
    '    validate: (value: string, args: readonly string[]) => value.length >= Number(args[0] || 0),',
    '    coerce: (value: string) => value.toLowerCase(),',
    '    tsType: "string",',
    '    example: "service-api"',
    '  }',
    '};',
    'const env = parseEnvContent("PORT=3000\\n");',
    'const layered = parseEnvFiles([".env.base", ".env.local"], { allowDuplicates: false });',
    'const processEnv = readProcessEnv({ SET: "1", SKIPPED: 2 });',
    'const env2 = parseFromSubpath("PORT=3000\\n");',
    'const schema = parseSchemaContent("PORT:port:required:Port\\nSLUG:slug(3):optional:Slug\\n", { customTypes });',
    'const conds = schema[SCHEMA_CONDITIONS];',
    'const resolved = resolveEnv(env, schema, { customTypes });',
    'const coerced = coerceEnv(env, schema, { customTypes, includeUnknown: true });',
    'const loaded = loadEnv({ env, schema, customTypes, includeUnknown: false });',
    'const fileReport = checkFiles([".env"], ".env.schema", { processEnv: true, customTypes });',
    'const report = check(env, schema, { strict: true, failOnWarnings: true, customTypes });',
    'const validationError = new EnvValidationError({ results: report.results, summary: report.summary });',
    'const validationCode: "ENV_VALIDATION_FAILED" = validationError.code;',
    'const kind = report.results[0]?.ruleKind;',
    'const json = formatJson(report.results, { failOnWarnings: true });',
    'const sarif = formatSarif(report.results, { envPath: ".env", schemaPath: ".env.schema", pretty: false });',
    'const table = formatResults(report.results, { env: { NO_COLOR: "1" }, stream: { isTTY: true }, color: false });',
    'const spec = parseTypeSpec("integer(1,5)");',
    'const cloned = cloneSchema(schema);',
    'const serialized = serializeSchema(cloned);',
    'const types = generateTypes(schema, { interfaceName: "ConsumerEnv", includeProcessEnv: false, customTypes });',
    'const example = generateExample(schema, { customTypes });',
    'const docs = generateDocs(schema, { title: "Consumer" });',
    'const subpathValues = [parseFilesSubpath, readProcessSubpath, cloneSchemaSubpath, serializeSchemaSubpath, resolveEnvSubpath, coerceEnvSubpath, formatSarifSubpath, generateTypesSubpath, generateExampleSubpath, generateDocsSubpath, isDevelopmentEnv, secretWarningsSubpath, describePresets, schemaFromPresetSubpath, debugCaught, isDebugEnabledSubpath, redactErrorSubpath];',
    '// @ts-expect-error args is readonly',
    'spec.args.push("6");',
    '// @ts-expect-error parseEnvFiles only accepts strings',
    'parseEnvFiles([42]);',
    'void [env2, conds, kind, json, sarif, table, isUri("postgresql://localhost/db"), layered, processEnv, resolved, coerced, loaded, fileReport, validationError, validationCode, serialized, types, example, docs, subpathValues];',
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
    "import path from 'node:path';",
    "import { check, checkFiles, cloneSchema, coerceEnv, EnvValidationError, formatCompact, formatGithubAnnotations, formatJson, formatJsonError, formatResults, formatSarif, formatSummary, generateDocs, generateExample, generateTypes, loadEnv, parseEnvContent, parseEnvFiles, parseSchemaContent, readProcessEnv, resolveEnv, sanitizeResult, sanitizeResults, sanitizeTerminalText, serializeSchema, summarizeResults, validate } from '@virajshoor/envguard';",
    "import { cloneSchema as parserCloneSchema, parseEnvContent as parseSub, parseEnvFiles as parseFilesSub, readProcessEnv as readProcessSub, serializeSchema as serializeSchemaSub } from '@virajshoor/envguard/parser';",
    "import { coerceEnv as validatorCoerceEnv, isUri, resolveEnv as validatorResolveEnv } from '@virajshoor/envguard/validator';",
    "import { formatSarif as reporterFormatSarif } from '@virajshoor/envguard/reporter';",
    "import { generateDocs as generatorDocs, generateExample as generatorExample, generateTypes as generatorTypes } from '@virajshoor/envguard/generator';",
    'const envPath = path.join("examples", ".env.example");',
    'const schemaPath = path.join("examples", ".env.schema.example");',
    'const env = parseEnvContent("PORT=3000\\n");',
    'const envSub = parseSub("PORT=3000\\n");',
    'const layered = parseEnvFiles(envPath);',
    'const filtered = readProcessEnv({ STRING_KEY: "1", NUMBER_KEY: 2 });',
    'const schema = parseSchemaContent("PORT:port:required:Port\\n");',
    'const report = check(env, schema, { strict: true });',
    'const filesReport = checkFiles(envPath, schemaPath, { secrets: true });',
    'const resolved = resolveEnv(env, schema);',
    'const coerced = coerceEnv(env, schema);',
    'const loaded = loadEnv({ env, schema });',
    'const cloned = cloneSchema(schema);',
    'const serialized = serializeSchema(cloned);',
    'const validationError = new EnvValidationError({ results: report.results, summary: report.summary });',
    'assert.equal(report.valid, true);',
    'assert.equal(envSub.PORT, "3000");',
    'assert.equal(typeof layered, "object");',
    'assert.equal(filtered.STRING_KEY, "1");',
    'assert.equal(Object.prototype.hasOwnProperty.call(filtered, "NUMBER_KEY"), false);',
    'assert.equal(resolved.PORT, "3000");',
    'assert.equal(coerced.PORT, 3000);',
    'assert.equal(loaded.PORT, 3000);',
    'assert.equal(typeof filesReport.valid, "boolean");',
    'assert.notEqual(cloned, schema);',
    'assert.equal(typeof serialized, "string");',
    'assert.equal(validationError.code, "ENV_VALIDATION_FAILED");',
    'assert.equal(isUri("postgresql://localhost/db"), true);',
    'assert.equal(JSON.parse(formatJson(report.results)).valid, true);',
    'assert.equal(JSON.parse(formatSarif(report.results, { pretty: false })).version, "2.1.0");',
    'assert.equal(typeof formatResults(report.results, { color: false }), "string");',
    'assert.equal(typeof summarizeResults(report.results).total, "number");',
    'assert.equal(typeof sanitizeResult(report.results[0]).reason, "string");',
    'assert.equal(Array.isArray(sanitizeResults(report.results)), true);',
    'assert.equal(typeof formatJsonError(new Error("boom")), "string");',
    'assert.equal(typeof formatSummary(report.results, { color: false }), "string");',
    'assert.equal(typeof formatCompact(report.results), "string");',
    'assert.equal(typeof formatGithubAnnotations(report.results), "string");',
    'assert.equal(sanitizeTerminalText("ok"), "ok");',
    'assert.equal(typeof generateTypes(schema), "string");',
    'assert.equal(typeof generateExample(schema), "string");',
    'assert.equal(typeof generateDocs(schema), "string");',
    'assert.equal(parseFilesSub, parseEnvFiles);',
    'assert.equal(readProcessSub, readProcessEnv);',
    'assert.equal(parserCloneSchema, cloneSchema);',
    'assert.equal(serializeSchemaSub, serializeSchema);',
    'assert.equal(validatorResolveEnv, resolveEnv);',
    'assert.equal(validatorCoerceEnv, coerceEnv);',
    'assert.equal(reporterFormatSarif(report.results), formatSarif(report.results));',
    'assert.equal(generatorTypes, generateTypes);',
    'assert.equal(generatorExample, generateExample);',
    'assert.equal(generatorDocs, generateDocs);',
    'assert.equal(validate(env, schema)[0].pass, true);'
  ].join('\n');

  const run = spawnSync(process.execPath, ['--input-type=module', '-e', esmScript], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8'
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});
