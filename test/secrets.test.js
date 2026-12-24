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

const LIVE_CREDENTIALS = [
  ['stripe secret key', `sk_live_${'A1'.repeat(12)}`],
  ['stripe restricted key', `rk_live_${'B2'.repeat(12)}`],
  ['AWS access key', 'AKIA1234567890ABCDEF'],
  ['AWS temporary access key', 'ASIA1234567890ABCDEF'],
  ['GitHub personal access token', `ghp_${'c3'.repeat(18)}`],
  ['GitHub fine-grained token', `github_pat_${'d4_'.repeat(9)}`],
  ['GitHub OAuth token', `gho_${'e5'.repeat(18)}`],
  ['Slack bot token', 'xoxb-1234567890-abcdefghij'],
  ['Slack user token', 'xoxp-1234567890-abcdefghij'],
  ['Google API key', `AIza${'f6G-'.repeat(8)}h7H`],
  ['SendGrid API key', `SG.${'i8'.repeat(9)}.${'j9'.repeat(9)}`]
];

function liveWarnings(env, options) {
  return secretWarnings(env, options).filter((warning) => warning.code === 'SECRET_LIVE_IN_DEV');
}

test('detects every live credential provider pattern in every development environment indicator', () => {
  for (const [label, credential] of LIVE_CREDENTIALS) {
    for (const nodeEnv of ['development', 'dev', 'local', 'test']) {
      const warnings = liveWarnings({ NODE_ENV: nodeEnv, SERVICE_CREDENTIAL: credential });
      assert.equal(warnings.length, 1, `${label} in NODE_ENV=${nodeEnv}`);
      assert.equal(warnings[0].pass, true);
      assert.equal(warnings[0].severity, 'warning');
      assert.equal(warnings[0].value, undefined);
      assert.equal(warnings[0].reason.includes(credential), false, `${label} leaked in warning reason`);
    }

    for (const indicator of ['APP_ENV', 'ENV']) {
      const warnings = liveWarnings({ [indicator]: 'development', SERVICE_CREDENTIAL: credential });
      assert.equal(warnings.length, 1, `${label} in ${indicator}`);
      assert.equal(warnings[0].reason.includes(credential), false);
    }
  }
});

test('uses the schema NODE_ENV default as a development indicator and trims/case-normalizes indicators', () => {
  const schema = parseSchemaContent('NODE_ENV:string:optional:Environment::default=development\n');
  const credential = LIVE_CREDENTIALS[0][1];

  const schemaDefault = liveWarnings({ SERVICE_CREDENTIAL: credential }, { schema });
  assert.equal(schemaDefault.length, 1);
  assert.equal(schemaDefault[0].reason.includes(credential), false);

  for (const indicator of [' Development ', 'DEV', 'Local', 'TEST']) {
    assert.equal(liveWarnings({ NODE_ENV: indicator, SERVICE_CREDENTIAL: credential }).length, 1, indicator);
  }
});

test('never emits live-credential warnings in production or without a development indicator', () => {
  for (const [, credential] of LIVE_CREDENTIALS) {
    assert.deepEqual(liveWarnings({ NODE_ENV: 'production', SERVICE_CREDENTIAL: credential }), []);
    assert.deepEqual(liveWarnings({ SERVICE_CREDENTIAL: credential }), []);
    assert.deepEqual(liveWarnings({ NODE_ENV: 'staging', SERVICE_CREDENTIAL: credential }), []);
    assert.deepEqual(liveWarnings({ APP_ENV: 'production', SERVICE_CREDENTIAL: credential }), []);
    assert.deepEqual(liveWarnings({ ENV: 'prod', SERVICE_CREDENTIAL: credential }), []);
  }
});

test('production NODE_ENV wins over a development secondary indicator for live credential detection', () => {
  const credential = LIVE_CREDENTIALS[0][1];
  assert.deepEqual(liveWarnings({ NODE_ENV: 'production', APP_ENV: 'development', SERVICE_CREDENTIAL: credential }), []);
  assert.equal(liveWarnings({ APP_ENV: 'development', ENV: 'production', SERVICE_CREDENTIAL: credential }).length, 1);
});

test('a fake prefix before a real-looking live credential still flags once without leaking the value', () => {
  for (const [, credential] of LIVE_CREDENTIALS) {
    const embedded = `fake-prefix ${credential} trailing`;
    const warnings = liveWarnings({ NODE_ENV: 'development', SERVICE_CREDENTIAL: embedded });
    assert.equal(warnings.length, 1, credential);
    assert.equal(warnings[0].reason.includes(credential), false);
    assert.equal(warnings[0].reason.includes(embedded), false);
    assert.match(warnings[0].reason, /^Live .+ detected in non-production environment$/);
  }
});

test('lookalikes that do not satisfy provider formats do not produce live-development warnings', () => {
  const lookalikes = [
    'sk_live_short',
    'rk_live_has-dash-not-word-chars',
    'AKIA123',
    'ASIA1234567890abcde', // lowercase letters are outside the AWS access-key alphabet
    'ghp_short',
    'github_pat_short',
    'gho_short',
    'xoxb-short',
    'xoxp-short',
    'AIza123',
    'SG.too.short'
  ];

  for (const value of lookalikes) {
    assert.deepEqual(liveWarnings({ NODE_ENV: 'development', SERVICE_CREDENTIAL: value }), [], value);
  }
});
