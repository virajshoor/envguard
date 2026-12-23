const test = require('node:test');
const assert = require('node:assert/strict');
const { secretWarnings, shannonEntropy } = require('../lib/secrets');
const { parseSchemaContent } = require('../lib/parser');

test('computes Shannon entropy accurately', () => {
  assert.equal(shannonEntropy(''), 0);
  assert.equal(shannonEntropy('aaaaaaaaaaaaaaaaaaaa'), 0);
  assert.equal(shannonEntropy('aB3$xY9!kL2@mN7#pQ4%rS8^tU1&') > 4, true);
  assert.equal(shannonEntropy('😀😀'), 0.5);
  assert.ok(Math.abs(shannonEntropy('aé😀aé😀') - 1.5) < 1e-12);
  const longSkewed = `${'a'.repeat(300)}b`;
  const pA = 300 / 301;
  const pB = 1 / 301;
  const expected = -(pA * Math.log2(pA) + pB * Math.log2(pB));
  assert.ok(Math.abs(shannonEntropy(longSkewed) - expected) < 1e-12);
});

test('detects localhost including IPv6 loopback without false-positiving on URL paths (F072)', () => {
  const warnings = secretWarnings({
    NODE_ENV: ' production ',
    DB_V6: 'postgresql://user:pass@[::1]:5432/app',
    DB_SUB: 'https://api.localhost/v1',
    DB_ZERO: 'http://0.0.0.0:8080',
    DB_LOOP: 'redis://127.0.0.2:6379',
    DOCS_URL: 'https://docs.example.com/localhost/guide'
  });

  const localhostKeys = warnings.filter((w) => w.code === 'SECRET_PROD_LOCALHOST').map((w) => w.key);
  assert.deepEqual(localhostKeys.sort(), ['DB_LOOP', 'DB_SUB', 'DB_V6', 'DB_ZERO']);
});

test('avoids false positives for high-entropy secrets and flags placeholders and low-entropy values (F073, I057)', () => {
  const warnings = secretWarnings({
    API_SECRET: 'change-me',
    STRONG_SECRET: '9fK2!xL8@pQ4#mN7$your_vB5%cZ1^wR',
    REPEATED_TOKEN: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    API_KEY: 'abc123'
  });

  assert.equal(warnings.some((w) => w.key === 'API_SECRET' && w.code === 'SECRET_PLACEHOLDER'), true);
  assert.equal(warnings.some((w) => w.key === 'STRONG_SECRET'), false);
  assert.equal(warnings.some((w) => w.key === 'REPEATED_TOKEN' && w.code === 'SECRET_LOW_ENTROPY'), true);
  assert.equal(warnings.some((w) => w.key === 'API_KEY' && w.code === 'SECRET_SHORT'), true);
});

test('does not emit duplicate short-secret warning for JWT_SECRET (F075)', () => {
  const warnings = secretWarnings({ JWT_SECRET: 'short123' });
  const jwtCodes = warnings.filter((w) => w.key === 'JWT_SECRET').map((w) => w.code);
  assert.equal(jwtCodes.includes('SECRET_JWT_SHORT'), true);
  assert.equal(jwtCodes.includes('SECRET_SHORT'), false);
});

test('detects PEM keys, test credentials, insecure HTTP in production, and schema sensitive modifier', () => {
  const schema = parseSchemaContent([
    'NODE_ENV:enum(development,production):required:Env:default=production',
    'CUSTOM_CRED:string:optional:Custom credential::sensitive',
    'CUSTOM_ENDPOINT:url:optional:Custom sensitive URL::sensitive',
    'CUSTOM_SAFE_HTTPS:url:optional:Custom sensitive HTTPS URL::sensitive',
    'EMPTY_CRED:string:optional:Empty credential::sensitive:allow-empty'
  ].join('\n'));

  const warnings = secretWarnings({
    CUSTOM_CRED: 'placeholder',
    CUSTOM_ENDPOINT: 'http://internal.example.org/foo',
    CUSTOM_SAFE_HTTPS: 'https://internal.example.org/foo',
    EMPTY_CRED: '',
    RSA_KEY: '-----BEGIN RSA PRIVATE KEY-----\nMIIE...',
    STRIPE_KEY: 'sk_test_1234567890abcdef',
    WEBHOOK_URL: 'http://hooks.example.com/receive',
    PLAIN_SETTING: 'test_mode_banner_enabled'
  }, { schema, warnEmptySensitive: true });

  const codes = new Map(warnings.map((w) => [`${w.key}:${w.code}`, w]));
  assert.equal(codes.has('CUSTOM_CRED:SECRET_PLACEHOLDER'), true);
  assert.equal(codes.has('CUSTOM_ENDPOINT:SECRET_PROD_INSECURE_HTTP'), true);
  assert.equal(codes.has('CUSTOM_SAFE_HTTPS:SECRET_PROD_INSECURE_HTTP'), false);
  assert.equal(codes.has('EMPTY_CRED:SECRET_EMPTY'), true);
  assert.equal(codes.has('RSA_KEY:SECRET_PEM_KEY'), true);
  assert.equal(codes.has('STRIPE_KEY:SECRET_PROD_TEST_CREDENTIAL'), true);
  assert.equal(codes.has('WEBHOOK_URL:SECRET_PROD_INSECURE_HTTP'), true);
  assert.equal(codes.has('PLAIN_SETTING:SECRET_PROD_TEST_CREDENTIAL'), false);
  assert.equal(warnings.every((w) => w.pass === true && w.severity === 'warning' && w.value === undefined && w.ruleKind === 'secret'), true);

  const devWarnings = secretWarnings({ NODE_ENV: 'development', CUSTOM_ENDPOINT: 'http://internal.example.org/foo' }, { schema });
  assert.equal(devWarnings.some((w) => w.code === 'SECRET_PROD_INSECURE_HTTP'), false);
});

test('handles null/invalid env inputs gracefully', () => {
  assert.deepEqual(secretWarnings(null), []);
  assert.deepEqual(secretWarnings([]), []);
});
