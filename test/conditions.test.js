const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEnvContent, parseSchemaContent } = require('../lib/parser');
const {
  RESULT_CODES,
  validate,
  validateKey,
  validateSchema,
  resolveEnv,
  testPattern
} = require('../lib/validator');

test('stateful /g and /y regexes produce deterministic repeated validation (BUG-06)', () => {
  const schema = parseSchemaContent([
    'GLOBAL_KEY:string:required:Global:/a/g',
    'STICKY_KEY:string:required:Sticky:/a/y',
    'DEFAULT_GLOBAL:string:optional:Default global:/a/g:default=a'
  ].join('\n'));
  const env = parseEnvContent('GLOBAL_KEY=a\nSTICKY_KEY=a\n');

  schema.GLOBAL_KEY.pattern.lastIndex = 5;
  for (let i = 0; i < 10; i += 1) {
    const results = validate(env, schema);
    assert.equal(results.length, 3, `Iteration ${i} count mismatch`);
    assert.deepEqual(results.map((r) => r.key), ['GLOBAL_KEY', 'STICKY_KEY', 'DEFAULT_GLOBAL']);
    assert.equal(results.every((r) => r.pass), true, `Iteration ${i} failed`);
    assert.equal(schema.GLOBAL_KEY.pattern.lastIndex, 0);
    assert.equal(schema.STICKY_KEY.pattern.lastIndex, 0);
  }

  const failed = validate(parseEnvContent('GLOBAL_KEY=b\nSTICKY_KEY=b\n'), schema);
  assert.equal(failed.filter((r) => !r.pass).length, 2);
  assert.equal(schema.GLOBAL_KEY.pattern.lastIndex, 0);
  assert.equal(testPattern('not-a-regex', 'a'), false);
});

test('validates defaults unconditionally even when key is present and handles allow-empty defaults (BUG-08)', () => {
  const badDefaultSchema = parseSchemaContent('PORT:port:optional:HTTP port:default=banana');
  const [resWhenPresent] = validate({ PORT: '3000' }, badDefaultSchema);
  assert.equal(resWhenPresent.pass, false);
  assert.equal(resWhenPresent.code, RESULT_CODES.INVALID_DEFAULT);

  const emptyDefaultNoAllow = parseSchemaContent('X:string:required::default=');
  const [resEmpty] = validate({}, emptyDefaultNoAllow);
  assert.equal(resEmpty.pass, false);
  assert.equal(resEmpty.code, RESULT_CODES.INVALID_DEFAULT);

  const emptyDefaultAllowed = parseSchemaContent('X:string:optional:note::default=:allow-empty');
  const [resAllowed] = validate({}, emptyDefaultAllowed);
  assert.equal(resAllowed.pass, true);
  assert.equal(resAllowed.code, RESULT_CODES.DEFAULT_DECLARED);
});

test('validates invalid types even when optional key is absent in hand-constructed schema (BUG-08)', () => {
  const handSchema = {
    X: { key: 'X', type: 'typo', required: false, description: '', pattern: null, defaultValue: undefined, allowEmpty: false, deprecated: false, deprecatedReason: '' }
  };
  const [res] = validate({}, handSchema);
  assert.equal(res.pass, false);
  assert.equal(res.code, RESULT_CODES.INVALID_SCHEMA);

  const badPatternRule = { key: 'Y', type: 'string', required: false, pattern: 'not-regex' };
  const badPatternRes = validateKey({ Y: 'ok' }, badPatternRule);
  assert.equal(badPatternRes.pass, false);
  assert.equal(badPatternRes.code, RESULT_CODES.INVALID_PATTERN);
});

test('boolean conditional rules normalize case consistently while non-boolean stays case-sensitive (BUG-09)', () => {
  const schema = parseSchemaContent([
    'A:boolean:required:Toggle:default=TRUE',
    'B:string:optional:Dependent',
    'C:string:optional:Required when A=true',
    'MODE:string:optional:Case-sensitive mode',
    'EXTRA:string:optional:Needs exact mode',
    '@forbidden-if:A=false:B:B forbidden when A is false',
    '@require-if:A=true:C:C required when A is true',
    '@require-if:MODE=Prod:EXTRA:EXTRA required when MODE=Prod'
  ].join('\n'));

  const r1 = validate(parseEnvContent('A=FALSE\nB=yes\n'), schema);
  assert.equal(r1.some((r) => r.key === 'B' && !r.pass && r.code === RESULT_CODES.CONDITION_FORBIDDEN), true);
  assert.equal(r1.some((r) => r.key === 'C' && !r.pass), false);

  const r2 = validate(parseEnvContent('MODE=prod\n'), schema);
  assert.equal(r2.some((r) => r.key === 'C' && !r.pass && r.code === RESULT_CODES.CONDITION_REQUIRED), true);
  assert.equal(r2.some((r) => r.key === 'EXTRA' && !r.pass), false);

  const r3 = validate(parseEnvContent('A=true\nC=present\n'), schema);
  assert.equal(r3.some((r) => r.key === 'C' && r.pass), true);
  assert.equal(r3.some((r) => r.key === 'B' && !r.pass), false);
});

test('schema defaults participate in conditional evaluation', () => {
  const schema = parseSchemaContent([
    'NODE_ENV:enum(development,test,production):required:Env:default=production',
    'SENTRY_DSN:url:optional:DSN',
    '@require-if:NODE_ENV=production:SENTRY_DSN:Need DSN in prod'
  ].join('\n'));

  const results = validate({}, schema);
  assert.equal(results.some((r) => r.key === 'SENTRY_DSN' && !r.pass && r.code === RESULT_CODES.CONDITION_REQUIRED), true);
});

test('enforces @require-if-present, @mutually-exclusive, and @require-one-of', () => {
  const schema = parseSchemaContent([
    'SSL_CERT:string:optional:Cert',
    'SSL_KEY:string:optional:Key',
    'SQLITE_PATH:string:optional:SQLite',
    'POSTGRES_URL:uri:optional:Postgres',
    'REDIS_URL:uri:optional:Redis',
    '@require-if-present:SSL_CERT:SSL_KEY:SSL_KEY required with SSL_CERT',
    '@mutually-exclusive:SQLITE_PATH:POSTGRES_URL:Choose SQLite or Postgres',
    '@require-one-of:SQLITE_PATH,POSTGRES_URL,REDIS_URL:At least one store required'
  ].join('\n'));

  const r1 = validate({ SSL_CERT: 'cert-data', SQLITE_PATH: './a.db', POSTGRES_URL: 'postgresql://localhost/db' }, schema);
  assert.equal(r1.some((r) => r.key === 'SSL_KEY' && r.code === RESULT_CODES.CONDITION_REQUIRED), true);
  assert.equal(r1.some((r) => r.key === 'POSTGRES_URL' && r.code === RESULT_CODES.CONDITION_FORBIDDEN), true);

  const r2 = validate({}, schema);
  assert.equal(r2.some((r) => r.code === RESULT_CODES.CONDITION_REQUIRED && r.key === 'SQLITE_PATH,POSTGRES_URL,REDIS_URL'), true);

  const r3 = validate({ REDIS_URL: 'redis://localhost:6379' }, schema);
  assert.equal(r3.every((r) => r.pass), true);
});

test('deprecated + allow-empty still emits deprecation warning (F047)', () => {
  const schema = parseSchemaContent('OLD_KEY:string:optional:Legacy::allow-empty:deprecated=Remove OLD_KEY');
  const [res] = validate({ OLD_KEY: '' }, schema);
  assert.equal(res.pass, true);
  assert.equal(res.severity, 'warning');
  assert.equal(res.code, RESULT_CODES.DEPRECATED);
  assert.equal(res.reason, 'Remove OLD_KEY');
});

test('enforces min-length and max-length modifiers on values and defaults', () => {
  const schema = parseSchemaContent('TOKEN:string:required:Token::min-length=4:max-length=8');
  assert.equal(validate({ TOKEN: 'ab' }, schema)[0].code, RESULT_CODES.LENGTH_TOO_SHORT);
  assert.equal(validate({ TOKEN: '123456789' }, schema)[0].code, RESULT_CODES.LENGTH_TOO_LONG);
  assert.equal(validate({ TOKEN: '12345' }, schema)[0].pass, true);

  const badDefault = parseSchemaContent('TOKEN:string:optional:Token::min-length=4:default=ab');
  assert.equal(validate({}, badDefault)[0].code, RESULT_CODES.INVALID_DEFAULT);
});

test('supports includeValues: false, warnEmptySchema, ignoreKeys, allowUnknown, and resolveEnv', () => {
  const schema = parseSchemaContent('PORT:port:required:Port:default=3000\nAPI_KEY:string:required:Key');
  const env = parseEnvContent('API_KEY=super-secret\nEXTRA_IGNORED=1\nEXTRA_BAD=2\n');

  const results = validate(env, schema, {
    strict: true,
    includeValues: false,
    ignoreKeys: ['EXTRA_IGNORED']
  });
  for (const r of results) {
    assert.equal(Object.prototype.hasOwnProperty.call(r, 'value'), false);
  }
  assert.equal(results.some((r) => r.key === 'EXTRA_IGNORED'), false);
  assert.equal(results.some((r) => r.key === 'EXTRA_BAD' && r.code === RESULT_CODES.UNKNOWN_KEY), true);

  const allowedAll = validate(env, schema, { strict: true, allowUnknown: true });
  assert.equal(allowedAll.some((r) => r.code === RESULT_CODES.UNKNOWN_KEY), false);

  const allowedSubset = validate(env, schema, { strict: true, allowUnknown: new Set(['EXTRA_IGNORED']) });
  assert.equal(allowedSubset.some((r) => r.key === 'EXTRA_IGNORED'), false);
  assert.equal(allowedSubset.some((r) => r.key === 'EXTRA_BAD' && r.code === RESULT_CODES.UNKNOWN_KEY), true);

  const emptyWarn = validate({}, parseSchemaContent(''), { warnEmptySchema: true, includeValues: false });
  assert.equal(emptyWarn.length, 1);
  assert.equal(emptyWarn[0].code, RESULT_CODES.EMPTY_SCHEMA);
  assert.equal(emptyWarn[0].severity, 'warning');

  const resolved = resolveEnv({ API_KEY: 'abc' }, schema);
  assert.equal(Object.getPrototypeOf(resolved), null);
  assert.equal(resolved.PORT, '3000');
  assert.equal(resolved.API_KEY, 'abc');
});

test('handles prototype keys and hand-constructed enumerable __conditions safely (BUG-03, BUG-04)', () => {
  const schema = parseSchemaContent('__proto__:string:required:Proto key\nconstructor:string:required:Ctor key');
  const env = parseEnvContent('__proto__=ok\nconstructor=ok2\n');
  const results = validate(env, schema, { strict: true });
  assert.equal(results.length, 2);
  assert.equal(results.every((r) => r.pass), true);

  const manualSchema = {
    A: { key: 'A', type: 'string', required: true, description: '', pattern: null, defaultValue: undefined, allowEmpty: false, deprecated: false, deprecatedReason: '' },
    __conditions: []
  };
  const manualResults = validate({ A: 'hi', __conditions: 'extra' }, manualSchema, { strict: true });
  assert.equal(manualResults.some((r) => r.key === 'A' && r.pass), true);
  assert.equal(manualResults.some((r) => r.key === '__conditions' && r.code === RESULT_CODES.UNKNOWN_KEY), true);
});

test('validateSchema catches null rules, bad rules, bad defaults, bad patterns, missing condition operands, and duplicate keys individually', () => {
  const nullRuleIssues = validateSchema({ X: null });
  assert.equal(nullRuleIssues.length, 1);
  assert.equal(nullRuleIssues[0].key, 'X');
  assert.match(nullRuleIssues[0].reason, /Invalid schema rule for key: X/);

  const mismatchedSchema = {
    X: { key: 'Y', type: 'integer', required: false, description: '', pattern: null, defaultValue: undefined, allowEmpty: false, deprecated: false, deprecatedReason: '' },
    Y: { key: 'Y', type: 'string', required: false, description: '', pattern: null, defaultValue: undefined, allowEmpty: false, deprecated: false, deprecatedReason: '' }
  };
  const mismatchIssues = validateSchema(mismatchedSchema);
  assert.equal(mismatchIssues.some((i) => i.key === 'X' && /does not match rule key "Y"/.test(i.reason)), true);
  const strictMismatch = validate({ X: 'bad' }, mismatchedSchema, { strict: true });
  assert.equal(strictMismatch.some((r) => r.key === 'X' && r.code === RESULT_CODES.UNKNOWN_KEY), true);

  const missingOperandIssues = validateSchema({
    __conditions: [{ type: 'require-if-present' }]
  });
  assert.equal(missingOperandIssues.length, 2);
  assert.equal(missingOperandIssues.some((i) => /missing a source key/.test(i.reason)), true);
  assert.equal(missingOperandIssues.some((i) => /missing a target key/.test(i.reason)), true);

  const badSchema = {
    '1BAD': { key: '1BAD', type: 'typo', required: 'yes', pattern: 'nope', minLength: 10, maxLength: 5, lineNumber: 2 },
    PORT: { key: 'PORT', type: 'port', required: true, defaultValue: 'banana', lineNumber: 3 },
    __conditions: [
      { type: 'unknown-cond', sourceKey: 'PORT', targetKey: 'NOPE', lineNumber: 4 },
      { type: 'require-one-of', keys: ['PORT'], lineNumber: 5 },
      { type: 'require-one-of', keys: ['PORT', 'PORT'], lineNumber: 6 },
      { type: 'require-if-missing', sourceKey: 'PORT', targetKey: 'PORT', lineNumber: 7 },
      { type: 'mutually-exclusive', sourceKey: 'PORT', targetKey: 'PORT', lineNumber: 8 },
      { type: 'require-if', sourceKey: 'PORT', targetKey: 'PORT', lineNumber: 9 },
      { type: 'require-if', sourceKey: 'PORT', targetKey: 'PORT', lineNumber: 10 }
    ]
  };
  const issues = validateSchema(badSchema);
  assert.equal(issues.every((i) => i.pass === false && i.code === RESULT_CODES.INVALID_SCHEMA), true);
  assert.equal(issues.some((i) => i.key === '1BAD' && /Invalid schema key/.test(i.reason) && i.lineNumber === 2), true);
  assert.equal(issues.some((i) => i.key === '1BAD' && /Unknown schema type/.test(i.reason)), true);
  assert.equal(issues.some((i) => i.key === '1BAD' && /Invalid required flag/.test(i.reason)), true);
  assert.equal(issues.some((i) => i.key === '1BAD' && /Invalid schema pattern/.test(i.reason)), true);
  assert.equal(issues.some((i) => i.key === '1BAD' && /min-length cannot exceed max-length/.test(i.reason)), true);
  assert.equal(issues.some((i) => i.key === 'PORT' && /Invalid schema default/.test(i.reason) && i.lineNumber === 3), true);
  assert.equal(issues.some((i) => /Unknown conditional rule type/.test(i.reason) && i.lineNumber === 4), true);
  assert.equal(issues.some((i) => /require-one-of requires at least two keys/.test(i.reason) && i.lineNumber === 5), true);
  assert.equal(issues.some((i) => /require-one-of keys must be distinct/.test(i.reason) && i.lineNumber === 6), true);
  assert.equal(issues.some((i) => /Conditional source and target keys must differ/.test(i.reason) && i.lineNumber === 7), true);
  assert.equal(issues.some((i) => /Mutually exclusive keys must differ/.test(i.reason) && i.lineNumber === 8), true);
  assert.equal(issues.some((i) => /missing an expected value/.test(i.reason) && i.lineNumber === 9), true);
  assert.equal(issues.some((i) => /Duplicate conditional rule/.test(i.reason) && i.lineNumber === 10), true);

  assert.throws(() => validate(null, {}), TypeError);
  assert.throws(() => validate({}, null), TypeError);
  assert.throws(() => resolveEnv(null, {}), TypeError);
  assert.throws(() => validateSchema(null), TypeError);
});
