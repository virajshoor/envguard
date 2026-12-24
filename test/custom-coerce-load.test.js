const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  parseSchemaContent,
  parseEnvFiles
} = require('../lib/parser');
const {
  validate,
  validateKey,
  validateSchema,
  validateTypeSpec,
  checkType,
  resolveEnv,
  coerceEnv
} = require('../lib/validator');
const {
  EnvValidationError,
  checkFiles,
  loadEnv
} = require('../lib/index');
const { makeTempDir, writeFile, assertNotContainsSecret } = require('./helpers-v16');

function slugTypes() {
  return {
    slug(value, args) {
      const min = Number(args[0]);
      const max = Number(args[1]);
      if (!/^[a-z0-9-]+$/.test(value)) {
        return 'Expected lowercase letters, numbers, and hyphens';
      }
      return value.length >= min && value.length <= max || `Expected slug length between ${min} and ${max}`;
    }
  };
}

test('customTypes support function validators, object descriptors, and type arguments', () => {
  const calls = [];
  const customTypes = {
    slug(value, args) {
      calls.push([value, args.slice()]);
      return slugTypes().slug(value, args);
    },
    region: {
      validate(value) {
        return /^[a-z]+-[a-z]+-\d$/.test(value) || { reason: 'Expected a cloud region' };
      },
      coerce(value) {
        return value.toUpperCase();
      },
      tsType: 'string',
      example: 'us-east-1'
    }
  };

  const schema = parseSchemaContent([
    'SLUG:slug(3,10):required:Slug',
    'REGION:region:required:Region',
    ''
  ].join('\n'), { customTypes });

  assert.equal(schema.SLUG.typeSpec.baseType, 'slug');
  assert.deepEqual(schema.SLUG.typeSpec.args, ['3', '10']);
  assert.equal(validate({ SLUG: 'good-1', REGION: 'us-east-1' }, schema, { customTypes }).every((result) => result.pass), true);
  assert.deepEqual(calls[0], ['good-1', ['3', '10']]);

  const bad = validate({ SLUG: '12', REGION: 'not a region' }, schema, { customTypes });
  assert.equal(bad[0].pass, false);
  assert.equal(bad[0].reason, 'Expected slug length between 3 and 10');
  assert.equal(bad[1].pass, false);
  assert.equal(bad[1].reason, 'Expected a cloud region');

  assert.equal(validateTypeSpec('slug(3,10)', 'BAD!', { customTypes }), 'Expected lowercase letters, numbers, and hyphens');
  assert.equal(validateTypeSpec('slug(3,10)', 'valid-1', { customTypes }), null);
  assert.equal(checkType('valid-1', 'slug(3,10)', { customTypes }), null);
  assert.match(checkType('BAD!', 'slug(3,10)', { customTypes }), /Expected lowercase/);
});

test('custom validator outcomes true, false, string reasons, and object results are normalized', () => {
  const customTypes = {
    'always-true': () => true,
    'always-false': () => false,
    'string-reason': () => 'custom string failure',
    'object-valid': () => ({ valid: true }),
    'object-reason': () => ({ valid: false, reason: 'custom object failure' }),
    'object-empty-reason': () => ({ valid: false, reason: '' })
  };
  const schema = parseSchemaContent([
    'TRUE_KEY:always-true:required:True',
    'FALSE_KEY:always-false:required:False',
    'STRING_KEY:string-reason:required:String',
    'OBJECT_VALID:object-valid:required:Object valid',
    'OBJECT_REASON:object-reason:required:Object reason',
    'OBJECT_EMPTY:object-empty-reason:required:Object empty',
    ''
  ].join('\n'), { customTypes });
  const results = validate({
    TRUE_KEY: 'x',
    FALSE_KEY: 'x',
    STRING_KEY: 'x',
    OBJECT_VALID: 'x',
    OBJECT_REASON: 'x',
    OBJECT_EMPTY: 'x'
  }, schema, { customTypes });

  assert.equal(results[0].pass, true);
  assert.equal(results[1].pass, false);
  assert.equal(results[1].reason, 'Expected a valid always-false');
  assert.equal(results[2].reason, 'custom string failure');
  assert.equal(results[3].pass, true);
  assert.equal(results[4].reason, 'custom object failure');
  assert.equal(results[5].reason, 'Expected a valid object-empty-reason');
});

test('customTypes filter prototype keys, reject malformed definitions, and never override built-ins', () => {
  const filtered = Object.create(null);
  Object.defineProperty(filtered, '__proto__', { value: () => false, enumerable: true });
  Object.defineProperty(filtered, 'constructor', { value: () => false, enumerable: true });
  Object.defineProperty(filtered, 'prototype', { value: () => false, enumerable: true });
  filtered.safe = () => true;

  const schema = parseSchemaContent('SAFE:safe:required:Safe\n', { customTypes: filtered });
  assert.equal(schema.SAFE.typeSpec.baseType, 'safe');
  assert.throws(
    () => parseSchemaContent('CTOR:constructor:required:Constructor\n', { customTypes: filtered }),
    /Unknown schema type "constructor"/
  );

  for (const badTypes of [
    { BADUPPER: () => true },
    { '1bad': () => true },
    { bad: null },
    { bad: {} },
    { bad: { validate: 'not-a-function' } },
    { bad: { validate: () => true, coerce: 1 } },
    { bad: { validate: () => true, tsType: 1 } },
    { bad: { validate: () => true, example: 1 } },
    [],
    'nope'
  ]) {
    assert.throws(() => parseSchemaContent('X:bad:required:X\n', { customTypes: badTypes }), TypeError);
  }

  const builtinPrecedence = parseSchemaContent('VALUE:string:required:Built-in\n', {
    customTypes: { string: () => 'custom string must not win' }
  });
  assert.equal(validate({ VALUE: 'anything' }, builtinPrecedence, {
    customTypes: { string: () => 'custom string must not win' }
  })[0].pass, true);
});

test('custom type metadata is isolated from the built-in type cache between calls', () => {
  const permissive = { cachetest: () => true };
  const restrictive = { cachetest: () => 'restrictive failure' };

  assert.equal(validateTypeSpec('cachetest'), 'Unknown schema type "cachetest"');
  assert.equal(validateTypeSpec('cachetest', 'value', { customTypes: permissive }), null);
  assert.equal(validateTypeSpec('cachetest'), 'Unknown schema type "cachetest"');
  assert.equal(validateTypeSpec('cachetest', 'value', { customTypes: restrictive }), 'restrictive failure');
  assert.equal(validateTypeSpec('cachetest', 'value', { customTypes: permissive }), null);
  assert.equal(checkType('value', 'cachetest'), 'Unknown schema type "cachetest"');

  const schema = parseSchemaContent('X:cachetest:required:X\n', { customTypes: permissive });
  assert.equal(validate({ X: 'value' }, schema, { customTypes: restrictive })[0].pass, false);
  assert.equal(validate({ X: 'value' }, schema, { customTypes: permissive })[0].pass, true);
  assert.equal(validate({ X: 'value' }, schema)[0].code, 'INVALID_SCHEMA');
});

test('customTypes have parity across parse, validateSchema, validateKey, validate, validateTypeSpec, checkType, and resolveEnv', () => {
  const customTypes = slugTypes();
  const schema = parseSchemaContent('SLUG:slug(3,10):optional:Slug::default=abc\n', { customTypes });

  assert.deepEqual(validateSchema(schema, { customTypes }), []);
  assert.equal(validateSchema(schema).some((issue) => /Unknown schema type/.test(issue.reason)), true);
  assert.equal(validateKey({ SLUG: 'abc' }, schema.SLUG, { customTypes }).pass, true);
  assert.equal(validateKey({ SLUG: 'x' }, schema.SLUG, { customTypes }).pass, false);
  assert.equal(validate({ SLUG: 'abc' }, schema, { customTypes })[0].pass, true);
  assert.equal(validateTypeSpec('slug(3,10)', 'BAD!', { customTypes}), 'Expected lowercase letters, numbers, and hyphens');
  assert.equal(checkType('abc', 'slug(3,10)', { customTypes }), null);

  const resolved = resolveEnv({}, schema, { customTypes });
  assert.equal(resolved.SLUG, 'abc');
  assert.equal(Object.getPrototypeOf(resolved), null);
});

test('custom validator exceptions produce a fixed debug diagnostic without leaking attacker-controlled error fields', () => {
  const secret = 'sk_live_exception_name_secret_1234567890';
  const customTypes = {
    throwing() {
      const error = new Error(`message contains ${secret}`);
      error.name = secret;
      throw error;
    }
  };
  const schema = parseSchemaContent('VALUE:throwing:required:Value\n', { customTypes });
  const logged = [];
  const originalError = console.error;
  const previousDebug = process.env.ENVGUARD_DEBUG;
  console.error = (line) => logged.push(String(line));
  process.env.ENVGUARD_DEBUG = '1';

  try {
    const [result] = validate({ VALUE: 'bad' }, schema, { customTypes });
    assert.equal(result.pass, false);
    assert.equal(result.reason, 'Expected a valid throwing');
  } finally {
    console.error = originalError;
    if (previousDebug === undefined) {
      delete process.env.ENVGUARD_DEBUG;
    } else {
      process.env.ENVGUARD_DEBUG = previousDebug;
    }
  }

  assert.equal(logged.length, 1);
  assert.match(logged[0], /\[envguard:debug\] custom-type: null/);
  assertNotContainsSecret(logged.join('\n'), secret);
});

test('custom type reasons redact exact input values and are suppressed entirely for sensitive rules', () => {
  const secret = 'custom-secret-value-123456789';
  const customTypes = {
    leaky(_value) {
      return `the value ${secret} is not acceptable`;
    },
    'leaky-object'(_value) {
      return { valid: false, reason: `object saw ${secret}` };
    }
  };
  const schema = parseSchemaContent([
    'PLAIN_VALUE:leaky:required:Plain',
    'OBJECT_VALUE:leaky-object:required:Object',
    'API_TOKEN:leaky:required:Sensitive',
    'MARKED:leaky:required:Marked::sensitive',
    ''
  ].join('\n'), { customTypes });
  const results = validate({
    PLAIN_VALUE: secret,
    OBJECT_VALUE: secret,
    API_TOKEN: secret,
    MARKED: secret
  }, schema, { customTypes });

  assert.equal(results[0].pass, false);
  assert.equal(results[0].reason.includes(secret), false);
  assert.match(results[0].reason, /\[redacted\]/);
  assert.equal(results[1].reason.includes(secret), false);
  assert.match(results[1].reason, /\[redacted\]/);
  assert.equal(results[2].reason, 'Expected a valid leaky');
  assert.equal(results[3].reason, 'Expected a valid leaky');
});

test('coerceEnv converts numeric, boolean, and json schema types while preserving validated strings', () => {
  const schema = parseSchemaContent([
    'PORT:port:required:Port',
    'INT:integer:required:Integer',
    'FLOAT:float:required:Float',
    'NUMBER:number:required:Number',
    'BOOL_TRUE:boolean:required:True boolean',
    'BOOL_FALSE:boolean:required:False boolean',
    'JSON_OBJECT:json(object):required:JSON object',
    'JSON_ARRAY:json(array):required:JSON array',
    'MODE:enum(dev,prod):required:Mode',
    'NAME:string:required:Name',
    ''
  ].join('\n'));

  const coerced = coerceEnv({
    PORT: '8080',
    INT: '-42',
    FLOAT: '3.25',
    NUMBER: '1e3',
    BOOL_TRUE: 'yes',
    BOOL_FALSE: 'off',
    JSON_OBJECT: '{"a":1}',
    JSON_ARRAY: '[1,2]',
    MODE: 'dev',
    NAME: 'envguard'
  }, schema);

  assert.equal(Object.getPrototypeOf(coerced), null);
  assert.equal(coerced.PORT, 8080);
  assert.equal(coerced.INT, -42);
  assert.equal(coerced.FLOAT, 3.25);
  assert.equal(coerced.NUMBER, 1000);
  assert.equal(coerced.BOOL_TRUE, true);
  assert.equal(coerced.BOOL_FALSE, false);
  assert.deepEqual(coerced.JSON_OBJECT, { a: 1 });
  assert.deepEqual(coerced.JSON_ARRAY, [1, 2]);
  assert.equal(coerced.MODE, 'dev');
  assert.equal(coerced.NAME, 'envguard');
});

test('coerceEnv accepts every documented boolean spelling and leaves invalid values as strings', () => {
  const keys = ['TRUE_WORD', 'TRUE_ONE', 'TRUE_YES', 'TRUE_ON', 'FALSE_WORD', 'FALSE_ZERO', 'FALSE_NO', 'FALSE_OFF', 'INVALID_BOOL'];
  const schema = parseSchemaContent(keys.map((key) => `${key}:boolean:required:${key}`).join('\n'));
  const coerced = coerceEnv({
    TRUE_WORD: 'true',
    TRUE_ONE: '1',
    TRUE_YES: 'yes',
    TRUE_ON: 'on',
    FALSE_WORD: 'false',
    FALSE_ZERO: '0',
    FALSE_NO: 'no',
    FALSE_OFF: 'off',
    INVALID_BOOL: 'not-boolean'
  }, schema);

  assert.equal(coerced.TRUE_WORD, true);
  assert.equal(coerced.TRUE_ONE, true);
  assert.equal(coerced.TRUE_YES, true);
  assert.equal(coerced.TRUE_ON, true);
  assert.equal(coerced.FALSE_WORD, false);
  assert.equal(coerced.FALSE_ZERO, false);
  assert.equal(coerced.FALSE_NO, false);
  assert.equal(coerced.FALSE_OFF, false);
  assert.equal(coerced.INVALID_BOOL, 'not-boolean');
});

test('coerceEnv keeps allow-empty blank and whitespace-only values as empty strings, never numeric zero', () => {
  const schema = parseSchemaContent([
    'EMPTY_NUMBER:number:optional:Empty number::allow-empty',
    'EMPTY_BOOLEAN:boolean:optional:Empty boolean::allow-empty',
    'EMPTY_STRING:string:optional:Empty string::allow-empty',
    ''
  ].join('\n'));
  const coerced = coerceEnv({
    EMPTY_NUMBER: '   ',
    EMPTY_BOOLEAN: '',
    EMPTY_STRING: '\t'
  }, schema);

  assert.equal(coerced.EMPTY_NUMBER, '');
  assert.equal(coerced.EMPTY_BOOLEAN, '');
  assert.equal(coerced.EMPTY_STRING, '');
});

test('coerceEnv resolves valid defaults, skips invalid defaults, honors custom coercers, and never mutates input', () => {
  const customTypes = {
    upper: {
      validate: (value) => /^[a-z-]+$/.test(value) || 'Expected lowercase',
      coerce(value, args) {
        return `${value.toUpperCase()}:${args.join('|')}`;
      }
    },
    throwing: {
      validate: () => true,
      coerce() {
        throw new Error('coerce failed');
      }
    }
  };
  const schema = parseSchemaContent([
    'PORT:port:optional:Port::default=3000',
    'BAD_PORT:port:optional:Bad port::default=banana',
    'CUSTOM:upper(alpha,beta):required:Custom',
    'THROWING:throwing:required:Throwing custom',
    ''
  ].join('\n'), { customTypes });
  const input = { CUSTOM: 'hello-world', THROWING: 'raw' };
  const coerced = coerceEnv(input, schema, { customTypes });

  assert.equal(coerced.PORT, 3000);
  assert.equal(Object.prototype.hasOwnProperty.call(coerced, 'BAD_PORT'), false);
  assert.equal(coerced.CUSTOM, 'HELLO-WORLD:alpha|beta');
  assert.equal(coerced.THROWING, 'raw');
  assert.deepEqual(input, { CUSTOM: 'hello-world', THROWING: 'raw' });
});

test('coerceEnv includeUnknown controls undeclared keys and invalid inputs throw TypeError', () => {
  const schema = parseSchemaContent('PORT:port:required:Port\n');
  const input = { PORT: '3000', EXTRA: 'yes', EXTRA_NUMBER: 7 };

  const withoutUnknown = coerceEnv(input, schema);
  assert.equal(Object.prototype.hasOwnProperty.call(withoutUnknown, 'EXTRA'), false);

  const withUnknown = coerceEnv(input, schema, { includeUnknown: true });
  assert.equal(withUnknown.EXTRA, 'yes');
  assert.equal(withUnknown.EXTRA_NUMBER, '7');

  for (const invalid of [null, [], 'x']) {
    assert.throws(() => coerceEnv(invalid, schema), TypeError);
    assert.throws(() => coerceEnv({ PORT: '3000' }, invalid), TypeError);
  }
});

test('loadEnv validates and coerces an in-memory env and schema object', () => {
  const schema = parseSchemaContent('PORT:port:required:Port\nFEATURE:boolean:optional:Feature::default=true\n');
  const config = loadEnv({
    env: { PORT: '3000' },
    schema,
    processEnv: false
  });

  assert.equal(config.PORT, 3000);
  assert.equal(config.FEATURE, true);
  assert.equal(Object.getPrototypeOf(config), null);
});

test('loadEnv loads envPath, layered envPaths, schemaPath, and processEnvSource in override order', (t) => {
  const dir = makeTempDir(t, 'envguard-load-files-');
  const base = writeFile(dir, 'base.env', 'PORT=3000\nMODE=base\n');
  const override = writeFile(dir, 'override.env', 'PORT=4000\n');
  const schemaPath = writeFile(dir, 'app.schema', 'PORT:port:required:Port\nMODE:enum(base,process):required:Mode\n');

  const fileConfig = loadEnv({ envPaths: [base, override], schemaPath, processEnv: false });
  assert.equal(fileConfig.PORT, 4000);
  assert.equal(fileConfig.MODE, 'base');

  const singlePath = loadEnv({ envPath: base, schemaPath, processEnv: false });
  assert.equal(singlePath.PORT, 3000);

  const layeredProcess = loadEnv({
    envPaths: [base, override],
    schemaPath,
    processEnv: true,
    processEnvSource: { MODE: 'process', PORT: '9000', IGNORED_NUMBER: 1 }
  });
  assert.equal(layeredProcess.PORT, 9000);
  assert.equal(layeredProcess.MODE, 'process');

  const processOnly = loadEnv({
    schemaPath,
    processEnv: true,
    processEnvSource: { MODE: 'process', PORT: '7000' }
  });
  assert.equal(processOnly.PORT, 7000);
  assert.equal(processOnly.MODE, 'process');

  assert.deepEqual(parseEnvFiles([base, override]).MODE, 'base');
});

test('loadEnv failOnWarnings throws EnvValidationError with 0 errors, warning count, and sanitized details', () => {
  const secret = 'abc';
  const schema = parseSchemaContent('NODE_ENV:string:required:Environment\nAPI_KEY:string:required:Key\n');
  let thrown;
  try {
    loadEnv({
      env: { NODE_ENV: 'development', API_KEY: secret },
      schema,
      secrets: true,
      failOnWarnings: true,
      processEnv: false
    });
  } catch (error) {
    thrown = error;
  }

  assert.ok(thrown instanceof EnvValidationError);
  assert.equal(thrown.code, 'ENV_VALIDATION_FAILED');
  assert.match(thrown.message, /\(0 errors, 1 warning\)/);
  assert.match(thrown.message, /API_KEY: Sensitive value looks unusually short/);
  assert.equal(thrown.summary.failed, 0);
  assert.equal(thrown.summary.warnings, 1);
  assert.equal(thrown.results.every((result) => !Object.prototype.hasOwnProperty.call(result, 'value')), true);
  assertNotContainsSecret(thrown.message, secret);
  assertNotContainsSecret(JSON.stringify(thrown.results), secret);
});

test('EnvValidationError and loadEnv never leak secret-bearing custom validation reasons or values', () => {
  const secret = 'ultra-secret-custom-input-123';
  const customTypes = {
    leaky() {
      return `bad because ${secret}`;
    }
  };
  const schema = parseSchemaContent('VALUE:leaky:required:Value\n', { customTypes });

  let thrown;
  try {
    loadEnv({ env: { VALUE: secret }, schema, customTypes, processEnv: false });
  } catch (error) {
    thrown = error;
  }

  assert.ok(thrown instanceof EnvValidationError);
  assert.match(thrown.message, /0 errors|1 error/);
  assert.match(thrown.message, /\[redacted\]/);
  assertNotContainsSecret(thrown.message, secret);
  assertNotContainsSecret(JSON.stringify(thrown.results), secret);
  assert.equal(thrown.results[0].pass, false);

  const direct = new EnvValidationError({
    results: [{ key: 'SECRET', type: 'string', required: true, pass: false, reason: `raw ${secret}`, value: secret }]
  });
  assertNotContainsSecret(direct.message, secret);
  assertNotContainsSecret(JSON.stringify(direct.results), secret);
});

test('checkFiles supports arrays and processEnv layering with processEnvSource', (t) => {
  const dir = makeTempDir(t, 'envguard-checkfiles-layer-');
  const base = writeFile(dir, 'base.env', 'MODE=file\nPORT=3000\n');
  const schemaPath = writeFile(dir, 'app.schema', 'MODE:enum(process):required:Mode\nPORT:port:required:Port\n');

  const report = checkFiles([base], schemaPath, {
    processEnv: true,
    processEnvSource: { MODE: 'process', PORT: '8000' }
  });
  assert.equal(report.valid, true);
  assert.equal(report.summary.failed, 0);

  const processOnly = checkFiles(null, schemaPath, {
    processEnv: true,
    processEnvSource: { MODE: 'process', PORT: '8000' }
  });
  assert.equal(processOnly.valid, true);

  const fileOnly = checkFiles(base, schemaPath);
  assert.equal(fileOnly.valid, false);
});

test('loadEnv validates option shapes and propagates parse errors for missing files', (t) => {
  const dir = makeTempDir(t, 'envguard-load-invalid-');
  const schemaPath = writeFile(dir, 'app.schema', 'PORT:port:required:Port\n');

  for (const invalid of [null, [], 'x']) {
    assert.throws(() => loadEnv(invalid), TypeError);
  }
  assert.throws(() => loadEnv({ env: null, schema: parseSchemaContent('PORT:port:required:Port\n') }), TypeError);
  assert.throws(() => loadEnv({ env: [], schema: parseSchemaContent('PORT:port:required:Port\n') }), TypeError);
  assert.throws(
    () => loadEnv({ envPath: path.join(dir, 'missing.env'), schemaPath }),
    (error) => error && error.code === 'ENOENT' && error.filePath.endsWith('missing.env')
  );
});
