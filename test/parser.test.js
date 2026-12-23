const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSchemaContent } = require('../lib/parser');

test('parses regex flags and quoted default values with colons', () => {
  const schema = parseSchemaContent([
    'NODE_ENV:string:required:Environment:/^prod$/i',
    'CALLBACK_URL:url:optional:Callback URL:default="https://example.com/callback"',
    ''
  ].join('\n'));

  assert.equal(schema.NODE_ENV.pattern.test('PROD'), true);
  assert.equal(schema.CALLBACK_URL.defaultValue, 'https://example.com/callback');
});

test('reports malformed regex flags with schema line context', () => {
  assert.throws(
    () => parseSchemaContent('NODE_ENV:string:required:Environment:/prod/z'),
    /Invalid regex on schema line 1: Invalid flags supplied to RegExp constructor/
  );
});

test('logs the original regex error when DEBUG is set', () => {
  const previousDebug = process.env.DEBUG;
  const previousEnvguardDebug = process.env.ENVGUARD_DEBUG;
  const logged = [];
  const originalError = console.error;
  console.error = (value) => {
    logged.push(String(value));
  };

  try {
    delete process.env.ENVGUARD_DEBUG;
    process.env.DEBUG = '1';
    assert.throws(
      () => parseSchemaContent('NODE_ENV:string:required:Environment:/prod/z'),
      /Invalid regex on schema line 1/
    );
    assert.equal(logged.length, 1);
    assert.match(logged[0], /Invalid flags supplied to RegExp constructor/);
  } finally {
    console.error = originalError;
    if (previousDebug === undefined) {
      delete process.env.DEBUG;
    } else {
      process.env.DEBUG = previousDebug;
    }
    if (previousEnvguardDebug === undefined) {
      delete process.env.ENVGUARD_DEBUG;
    } else {
      process.env.ENVGUARD_DEBUG = previousEnvguardDebug;
    }
  }
});

test('rejects malformed conditional expressions clearly', () => {
  assert.throws(
    () => parseSchemaContent([
      'NODE_ENV:string:required:Environment',
      'SENTRY_DSN:url:optional:Sentry DSN',
      '@require-if:NODE_ENV=:SENTRY_DSN',
      ''
    ].join('\n')),
    /Invalid conditional rule on schema line 3: expected @require-if:KEY=value:TARGET\[:reason\]/
  );
});

test('documents that raw colons in schema descriptions are ambiguous', () => {
  assert.throws(
    () => parseSchemaContent('PORT:port:required:HTTP: port'),
    /Invalid schema modifier on line 1: port/
  );
});
