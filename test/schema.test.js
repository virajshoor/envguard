const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SCHEMA_CONDITIONS,
  SchemaParseError,
  parseSchemaContent,
  parseSchemaFile,
  getConditions,
  cloneSchema,
  serializeSchema
} = require('../lib/parser');
const { validate } = require('../lib/validator');

test('handles apostrophes in descriptions without disabling rules (BUG-05)', () => {
  const schema = parseSchemaContent("USER_NAME:string:required:User's full name:/^ok$/");
  assert.equal(schema.USER_NAME.description, "User's full name");
  assert.ok(schema.USER_NAME.pattern instanceof RegExp);

  const [bad] = validate({ USER_NAME: 'bad' }, schema);
  assert.equal(bad.pass, false);
  assert.equal(bad.code, 'PATTERN_MISMATCH');

  const [good] = validate({ USER_NAME: 'ok' }, schema);
  assert.equal(good.pass, true);
});

test('rejects unclosed quotes and unclosed regexes with line numbers', () => {
  assert.throws(
    () => parseSchemaContent('KEY:string:required:"unclosed description\n'),
    (err) => err instanceof SchemaParseError && err.line === 1 && /Unclosed quote/.test(err.message)
  );
  assert.throws(
    () => parseSchemaContent('KEY:string:required:desc:/unclosed\n'),
    (err) => err instanceof SchemaParseError && err.line === 1 && /Unclosed regex/.test(err.message)
  );
});

test('supports leading spaces before regex, character classes with slashes/colons, and escaped colons', () => {
  const schema = parseSchemaContent([
    '\uFEFFPATTERN_A:string:required:desc: /[a/b:c]+/i',
    'ESCAPED_DESC:string:optional:Host\\:Port value',
    'QUOTED_DESC:string:optional:"HTTP: port value"',
    'OMITTED_DESC_REGEX:string:required:/^abc$/',
    'OMITTED_DESC_MOD:port:required:default=3000'
  ].join('\n'));

  assert.equal(schema.PATTERN_A.pattern.test('a/b:c'), true);
  assert.equal(schema.ESCAPED_DESC.description, 'Host:Port value');
  assert.equal(schema.QUOTED_DESC.description, 'HTTP: port value');
  assert.equal(schema.OMITTED_DESC_REGEX.pattern.test('abc'), true);
  assert.equal(schema.OMITTED_DESC_MOD.defaultValue, '3000');
});

test('rejects duplicate modifiers, invalid length bounds, empty regex, and pattern DoS limits', () => {
  assert.throws(() => parseSchemaContent('A:string:optional:d::default=1:default=2'), /Duplicate default modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::allow-empty:allow-empty'), /Duplicate allow-empty modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::deprecated:deprecated=old'), /Duplicate deprecated modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::sensitive:sensitive'), /Duplicate sensitive modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::min-length=2:min-length=4'), /Duplicate min-length modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::max-length=10:max-length=20'), /Duplicate max-length modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::min-length=10:max-length=5'), /min-length cannot exceed max-length/);
  assert.throws(() => parseSchemaContent('A:string:optional:d::min-length=-1'), /Invalid schema modifier/);
  assert.throws(() => parseSchemaContent('A:string:optional:d://'), /empty regex pattern/);
  assert.throws(
    () => parseSchemaContent(`A:string:optional:d:/${'a'.repeat(50)}/`, { maxPatternLength: 20 }),
    /pattern exceeds 20 characters/
  );
  assert.throws(() => parseSchemaContent('A:string:optional:d:'), /trailing empty field/);
});

test('validates schema type specs eagerly during parse (BUG-08)', () => {
  assert.throws(() => parseSchemaContent('X:typo:optional'), /Invalid schema type on line 1/);
  assert.throws(() => parseSchemaContent('X:string():optional'), /Type "string" does not accept arguments/);
  assert.throws(() => parseSchemaContent('X:integer(,):optional'), /Invalid integer range/);
  assert.throws(() => parseSchemaContent('X:integer(1,,5):optional'), /Invalid integer range/);
  assert.throws(() => parseSchemaContent('X:enum(a,,b):optional'), /Enum values must not be empty/);
  assert.throws(() => parseSchemaContent('X:enum(a,a):optional'), /Duplicate enum value/);
  assert.throws(() => parseSchemaContent('X:number(10,1):optional'), /Invalid number range/);
});

test('supports validateDefaults option during parse with full length/type/pattern parity', () => {
  assert.throws(
    () => parseSchemaContent('PORT:port:optional:HTTP port:default=banana', { validateDefaults: true }),
    /Invalid schema default on line 1/
  );
  assert.throws(
    () => parseSchemaContent('KEY:string:required::default=', { validateDefaults: true }),
    /Invalid schema default on line 1: Value is empty/
  );
  assert.throws(
    () => parseSchemaContent('KEY:string:required:d:/^ok$/:default=no', { validateDefaults: true }),
    /Invalid schema default on line 1: does not match/
  );
  assert.throws(
    () => parseSchemaContent('X:string:required:d::default=a:min-length=2', { validateDefaults: true }),
    /Invalid schema default on line 1: Expected at least 2 characters/
  );
  assert.throws(
    () => parseSchemaContent('X:string:required:d::default=abcdef:max-length=3', { validateDefaults: true }),
    /Invalid schema default on line 1: Expected at most 3 characters/
  );
  const ok = parseSchemaContent('PORT:port:optional:HTTP port:default=8080', { validateDefaults: true });
  assert.equal(ok.PORT.defaultValue, '8080');
});

test('isolates condition metadata from __conditions env key (BUG-04)', () => {
  const emptySchema = parseSchemaContent('');
  assert.equal(Object.getPrototypeOf(emptySchema), null);
  assert.deepEqual(getConditions(emptySchema), []);

  const strictResults = validate({ __conditions: 'surprise' }, emptySchema, { strict: true });
  assert.equal(strictResults.length, 1);
  assert.equal(strictResults[0].key, '__conditions');
  assert.equal(strictResults[0].code, 'UNKNOWN_KEY');

  const explicitSchema = parseSchemaContent([
    '__conditions:string:required:Actual env var named __conditions',
    'OTHER:string:optional:Other var',
    '@require-if:__conditions=go:OTHER:Need OTHER'
  ].join('\n'));

  assert.equal(explicitSchema.__conditions.key, '__conditions');
  assert.equal(getConditions(explicitSchema).length, 1);
  assert.equal(explicitSchema[SCHEMA_CONDITIONS].length, 1);

  const results = validate({ __conditions: 'go' }, explicitSchema, { strict: true });
  assert.equal(results.some((r) => r.key === '__conditions' && r.pass), true);
  assert.equal(results.some((r) => r.key === 'OTHER' && !r.pass && r.code === 'CONDITION_REQUIRED'), true);
});

test('validates all conditional directives, line numbers, surplus fields, and duplicates', () => {
  assert.throws(() => parseSchemaContent('@unknown:A:B'), /Unknown schema directive on line 1/);
  assert.throws(
    () => parseSchemaContent('A:string:optional\nB:string:optional\n@require-if:A=1:B:reason:surplus'),
    /Invalid conditional rule on schema line 3/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\n@require-if-missing:A:A'),
    /source and target keys must differ/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\n@mutually-exclusive:A:A'),
    /mutually exclusive keys must differ/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\n@require-one-of:A,A'),
    /require-one-of keys must be distinct/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\n@require-one-of:A'),
    /expected @require-one-of/
  );
  assert.throws(
    () => parseSchemaContent('A:string:maybe'),
    /Invalid required flag on schema line 1: maybe/
  );
  assert.throws(
    () => parseSchemaContent('A:string'),
    /Invalid schema line 1/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\nB:string:optional\n@require-if:A=1:B\n@require-if:A=1:B'),
    /Duplicate conditional rule on schema line 4/
  );
  assert.throws(
    () => parseSchemaContent('A:string:optional\n@require-if:A=1:MISSING_TARGET'),
    /undeclared target key: MISSING_TARGET on schema line 2/
  );
  assert.throws(
    () => parseSchemaContent('B:string:optional\n@require-if:MISSING_SOURCE=1:B'),
    /undeclared source key: MISSING_SOURCE on schema line 2/
  );

  const schema = parseSchemaContent([
    'A:string:optional:A',
    'B:string:optional:B',
    'C:string:optional:C',
    '@require-if:A = "foo bar":B:"Reason: with colon"',
    '@require-if-present:A:C',
    '@mutually-exclusive:B:C',
    '@require-one-of:A,B,C:"Pick one: A, B, or C"'
  ].join('\n'));

  const conditions = getConditions(schema);
  assert.equal(conditions.length, 4);
  assert.equal(conditions[0].expectedValue, 'foo bar');
  assert.equal(conditions[0].reason, 'Reason: with colon');
  assert.equal(conditions[0].lineNumber, 4);
  assert.equal(conditions[3].type, 'require-one-of');
  assert.deepEqual(conditions[3].keys, ['A', 'B', 'C']);
});

test('cloneSchema and serializeSchema preserve rules, __conditions key, reserved descriptions, regexes, modifiers, and all directives', () => {
  const original = parseSchemaContent([
    '__conditions:string:required:Actual conditions key',
    'NODE_ENV:enum(development,test,production):required:App env',
    'PORT:port:required:HTTP port:default=3000',
    'RESERVED_ALLOW:string:optional:"allow-empty"',
    'RESERVED_SENS:string:optional:"sensitive"',
    'RESERVED_PATH:string:optional:"/tmp"',
    'RESERVED_QUOTE:string:optional:"say \\"hi\\"\\\\now"',
    'TOKEN:string:optional:API token:/^[a-z0-9]+$/i:min-length=4:max-length=32:sensitive',
    'LEGACY:string:optional:Old key::allow-empty:deprecated="Use TOKEN: v2"',
    '@require-if:NODE_ENV=production:TOKEN:Need token in prod',
    '@forbidden-if:NODE_ENV=test:LEGACY:No legacy in test',
    '@require-if-missing:PORT:TOKEN:Need token without port',
    '@require-if-present:__conditions:PORT:Need port with __conditions',
    '@mutually-exclusive:TOKEN:LEGACY:Not both',
    '@require-one-of:PORT,TOKEN:Need either'
  ].join('\n'));

  const cloned = cloneSchema(original);
  assert.notEqual(cloned, original);
  assert.notEqual(cloned.TOKEN.pattern, original.TOKEN.pattern);
  assert.equal(cloned.__conditions.key, '__conditions');
  assert.equal(getConditions(cloned).length, 6);

  cloned.TOKEN.pattern.lastIndex = 99;
  assert.equal(original.TOKEN.pattern.lastIndex, 0);

  const serialized = serializeSchema(original);
  const reparsed = parseSchemaContent(serialized);
  assert.equal(reparsed.__conditions.key, '__conditions');
  assert.equal(reparsed.RESERVED_ALLOW.description, 'allow-empty');
  assert.equal(reparsed.RESERVED_ALLOW.allowEmpty, false);
  assert.equal(reparsed.RESERVED_SENS.description, 'sensitive');
  assert.equal(reparsed.RESERVED_SENS.sensitive, false);
  assert.equal(reparsed.RESERVED_PATH.description, '/tmp');
  assert.equal(reparsed.RESERVED_PATH.pattern, null);
  assert.equal(reparsed.RESERVED_QUOTE.description, 'say "hi"\\now');
  assert.equal(reparsed.PORT.defaultValue, '3000');
  assert.equal(reparsed.TOKEN.minLength, 4);
  assert.equal(reparsed.TOKEN.maxLength, 32);
  assert.equal(reparsed.TOKEN.sensitive, true);
  assert.equal(reparsed.LEGACY.allowEmpty, true);
  assert.equal(reparsed.LEGACY.deprecated, true);
  assert.equal(reparsed.LEGACY.deprecatedReason, 'Use TOKEN: v2');
  assert.equal(getConditions(reparsed).length, 6);
});

test('rejects invalid inputs to parseSchemaContent, cloneSchema, serializeSchema, and parseSchemaFile', (t) => {
  assert.throws(() => parseSchemaContent(null), TypeError);
  assert.throws(() => cloneSchema(null), TypeError);
  assert.throws(() => serializeSchema(null), TypeError);
  assert.deepEqual(getConditions(null), []);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-schema-dir-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => parseSchemaFile(dir), (err) => err.code === 'EISDIR');
});

test('splitSchemaLine preserves quote/regex rules with unicode whitespace, escapes, and large whitespace prefixes', () => {
  const quoteLine = `Q:string:required:${' '.repeat(5000)}a${" '".repeat(5000)}`;
  const slashLine = `S:string:required:${' '.repeat(5000)}a${'/'.repeat(5000)}`;
  const edgeLine = [
    'MOD:string:optional:d::default=\u00a0"a:b"',
    'ESC_EQ:string:optional:\\="x:y"',
    'NON_ASCII_WS:string:optional:\u00a0/^[a-z]+$/'
  ].join('\n');

  const parsedQ = parseSchemaContent(quoteLine);
  assert.equal(parsedQ.Q.description, `a${" '".repeat(5000)}`);
  const parsedS = parseSchemaContent(slashLine);
  assert.equal(parsedS.S.description, `a${'/'.repeat(5000)}`);
  const parsedEdge = parseSchemaContent(edgeLine);
  assert.equal(parsedEdge.MOD.defaultValue, 'a:b');
  assert.equal(parsedEdge.ESC_EQ.description, '\\="x:y"');
  assert.equal(parsedEdge.NON_ASCII_WS.pattern.test('abc'), true);
});
