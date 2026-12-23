const test = require('node:test');
const assert = require('node:assert/strict');
const { starterSchema, looksLikeJson, inferType, schemaFromEnv } = require('../lib/generator');
const { parseEnvContent, parseSchemaContent } = require('../lib/parser');
const { validate } = require('../lib/validator');

test('starterSchema parses cleanly and accepts real PostgreSQL URIs (F090)', () => {
  const content = starterSchema();
  const schema = parseSchemaContent(content);
  const env = parseEnvContent([
    'NODE_ENV=development',
    'PORT=3000',
    'DATABASE_URL=postgresql://user:pass@localhost:5432/app'
  ].join('\n'));
  const results = validate(env, schema);
  assert.equal(results.every((r) => r.pass), true);
});

test('inferType detects booleans, urls, uris, emails, ports, integers, floats, uuids, ips, json, and sensitive numeric tokens', () => {
  assert.equal(inferType('FEATURE_ENABLED', 'true'), 'boolean');
  assert.equal(inferType('APP_URL', 'https://example.com'), 'url');
  assert.equal(inferType('DATABASE_URL', 'postgresql://user:pass@localhost:5432/app'), 'uri');
  assert.equal(inferType('REDIS_URL', 'redis://localhost:6379/0'), 'uri');
  assert.equal(inferType('ADMIN_EMAIL', 'ops@example.com'), 'email');
  assert.equal(inferType('HTTP_PORT', '8080'), 'port');
  assert.equal(inferType('PORT_ADMIN', '9000'), 'port');
  assert.equal(inferType('AIRPORT', '3000'), 'integer');
  assert.equal(inferType('RATIO', '0.75'), 'float');
  assert.equal(inferType('TENANT_ID', '550e8400-e29b-41d4-a716-446655440000'), 'uuid');
  assert.equal(inferType('BIND_IP', '127.0.0.1'), 'ip');
  assert.equal(inferType('CONFIG', '{"a":1}'), 'json');
  assert.equal(inferType('LIST', '[1,2,3]'), 'json');
  assert.equal(inferType('API_KEY', '123456789'), 'string');
  assert.equal(inferType('USER_PIN', '482910'), 'string');
  assert.equal(inferType('SECRET_CODE', '99999'), 'string');
  assert.equal(inferType('PLAIN', 'hello'), 'string');

  assert.equal(looksLikeJson('{"a":1}'), true);
  assert.equal(looksLikeJson('[1]'), true);
  assert.equal(looksLikeJson('{not valid json}'), false);
  assert.equal(looksLikeJson('42'), false);
  assert.equal(looksLikeJson(null), false);
});

test('schemaFromEnv generates self-consistent schemas including blank values and --optional mode (F087, I085)', () => {
  const env = parseEnvContent([
    'PORT=3000',
    'DATABASE_URL=postgresql://user:pass@localhost:5432/app',
    'EMPTY_NOTE=',
    'API_KEY=123456'
  ].join('\n'));

  const requiredSchemaText = schemaFromEnv(env);
  assert.match(requiredSchemaText, /EMPTY_NOTE:string:required:Inferred from env file::allow-empty/);
  const parsed = parseSchemaContent(requiredSchemaText);
  const results = validate(env, parsed);
  assert.equal(results.every((r) => r.pass), true);

  const optionalSchemaText = schemaFromEnv(env, { defaultRequired: false });
  assert.match(optionalSchemaText, /PORT:port:optional:Inferred from env file/);

  assert.throws(() => schemaFromEnv(null), TypeError);
  assert.throws(() => schemaFromEnv({ '1BAD': 'x' }), TypeError);
});
