const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  EnvParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile
} = require('../lib/parser');

test('strips UTF-8 BOM and handles LF, CRLF, and CR line endings', () => {
  const bomEnv = parseEnvContent('\uFEFFFIRST=one\r\nSECOND=two\rTHIRD=three\n');
  assert.equal(bomEnv.FIRST, 'one');
  assert.equal(bomEnv.SECOND, 'two');
  assert.equal(bomEnv.THIRD, 'three');
  assert.equal(Object.getPrototypeOf(bomEnv), null);
});

test('handles special JavaScript property names safely (BUG-03)', () => {
  const env = parseEnvContent([
    '__proto__=safe-proto',
    'constructor=safe-ctor',
    'toString=safe-str',
    'valueOf=safe-val',
    'hasOwnProperty=safe-own'
  ].join('\n'));

  assert.equal(Object.getPrototypeOf(env), null);
  assert.equal(env.__proto__, 'safe-proto');
  assert.equal(env.constructor, 'safe-ctor');
  assert.equal(env.toString, 'safe-str');
  assert.equal(env.valueOf, 'safe-val');
  assert.equal(env.hasOwnProperty, 'safe-own');
  assert.equal(({}).polluted, undefined);

  assert.throws(
    () => parseEnvContent('__proto__=first\n__proto__=second\n'),
    (err) => err instanceof EnvParseError && err.line === 2 && err.key === '__proto__'
  );
});

test('handles backslash parity before closing quotes and inline comments', () => {
  const env = parseEnvContent([
    'WIN_PATH="C:\\\\Users\\\\app\\\\" # trailing comment',
    'ESCAPED_QUOTE="hello \\"world\\"" # inline',
    'EMPTY_DOUBLE=""',
    "EMPTY_SINGLE=''",
    "APOSTROPHE=Bob's App # comment after apostrophe",
    'URL_FRAGMENT=https://example.com/a#b # real comment'
  ].join('\n'));

  assert.equal(env.WIN_PATH, 'C:\\Users\\app\\');
  assert.equal(env.ESCAPED_QUOTE, 'hello "world"');
  assert.equal(env.EMPTY_DOUBLE, '');
  assert.equal(env.EMPTY_SINGLE, '');
  assert.equal(env.APOSTROPHE, "Bob's App");
  assert.equal(env.URL_FRAGMENT, 'https://example.com/a#b');
});

test('supports export with spaces or tabs and rejects bare export', () => {
  const env = parseEnvContent('export\tTAB_KEY=ok\nexport   SPACE_KEY=ok2\n');
  assert.equal(env.TAB_KEY, 'ok');
  assert.equal(env.SPACE_KEY, 'ok2');

  assert.throws(
    () => parseEnvContent('export\n'),
    (err) => err instanceof EnvParseError && err.line === 1
  );
  assert.throws(
    () => parseEnvContent('export   \n'),
    /Invalid export on line 1/
  );
});

test('supports multiline double-quoted and single-quoted values preserving whitespace and accurate line numbers', () => {
  const lines = parseEnvLines([
    'CERT="first   ',
    '\tindented',
    '',
    'line3" # comment',
    "RAW='single1   ",
    "single2'",
    'AFTER=done'
  ].join('\n'));

  assert.equal(lines.length, 3);
  assert.equal(lines[0].key, 'CERT');
  assert.equal(lines[0].value, 'first   \n\tindented\n\nline3');
  assert.equal(lines[0].lineNumber, 1);
  assert.equal(lines[0].endLineNumber, 4);

  assert.equal(lines[1].key, 'RAW');
  assert.equal(lines[1].value, 'single1   \nsingle2');
  assert.equal(lines[1].lineNumber, 5);
  assert.equal(lines[1].endLineNumber, 6);

  assert.equal(lines[2].key, 'AFTER');
  assert.equal(lines[2].lineNumber, 7);
});

test('rejects unclosed quotes and trailing garbage after closing quotes', () => {
  assert.throws(
    () => parseEnvContent('SECRET="unterminated\n'),
    (err) => err instanceof EnvParseError && err.line === 1 && /Unclosed quoted value/.test(err.message)
  );
  assert.throws(
    () => parseEnvContent("SECRET='unterminated"),
    /Unclosed quoted value on line 1/
  );
  assert.throws(
    () => parseEnvContent('KEY="abc" garbage\n'),
    /Trailing characters after quoted value on line 1/
  );
});

test('decodes double-quoted escape sequences accurately', () => {
  const env = parseEnvContent([
    'ESCAPES="a\\nb\\rc\\td\\be\\ff\\0g\\$h\\\'i\\"j\\\\k\\u0041"',
    'LITERAL_BACKSLASH_N="\\\\n"',
    'UNKNOWN="\\q"'
  ].join('\n'));

  assert.equal(env.ESCAPES, 'a\nb\rc\td\be\ff\0g$h\'i"j\\kA');
  assert.equal(env.LITERAL_BACKSLASH_N, '\\n');
  assert.equal(env.UNKNOWN, '\\q');
});

test('supports allowDuplicates and expandVariables options including process.env fallback and unknown vars', () => {
  const dup = parseEnvContent('A=1\nA=2\n', { allowDuplicates: true });
  assert.equal(dup.A, '2');

  process.env.ENVGUARD_TEST_FALLBACK = 'from-proc';
  try {
    const expanded = parseEnvContent([
      'HOST=example.com',
      'URL="https://${HOST}/api"',
      'CHAINED="$URL/v1"',
      'FROM_PROC="$ENVGUARD_TEST_FALLBACK"',
      'UNKNOWN="$ENVGUARD_NOT_DEFINED_XYZ"',
      'ESCAPED="\\$HOST"',
      "SINGLE='${HOST}'"
    ].join('\n'), { expandVariables: true });

    assert.equal(expanded.URL, 'https://example.com/api');
    assert.equal(expanded.CHAINED, 'https://example.com/api/v1');
    assert.equal(expanded.FROM_PROC, 'from-proc');
    assert.equal(expanded.UNKNOWN, '$ENVGUARD_NOT_DEFINED_XYZ');
    assert.equal(expanded.ESCAPED, '$HOST');
    assert.equal(expanded.SINGLE, '${HOST}');
  } finally {
    delete process.env.ENVGUARD_TEST_FALLBACK;
  }
});

test('rejects non-string inputs, invalid lines, invalid keys, and unreadable files', (t) => {
  assert.throws(() => parseEnvContent(null), TypeError);
  assert.throws(() => parseEnvContent(123), TypeError);
  assert.throws(() => parseEnvContent('NO_EQUALS_HERE'), /Invalid \.env line 1/);
  assert.throws(() => parseEnvContent('123BAD=val'), /Invalid \.env key on line 1/);

  assert.equal(isValidEnvKey('VALID_KEY_1'), true);
  assert.equal(isValidEnvKey('1BAD'), false);
  assert.equal(isValidEnvKey(null), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-dotenv-dir-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(
    () => parseEnvFile(dir),
    (err) => err.message.includes(dir) && err.code === 'EISDIR'
  );
  assert.throws(
    () => parseEnvFile(path.join(dir, 'does-not-exist.env')),
    (err) => err.code === 'ENOENT'
  );
});
