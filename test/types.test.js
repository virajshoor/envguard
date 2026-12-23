const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SUPPORTED_TYPES,
  parseTypeSpec,
  validateTypeSpec,
  checkType,
  isEmpty,
  isNumber,
  isInteger,
  isBoolean,
  isUrl,
  isUri,
  isEmail,
  isPort,
  isJson,
  isHostname,
  isIp,
  isUuid,
  isDuration,
  isSemver,
  isBase64,
  isHex
} = require('../lib/validator');

test('SUPPORTED_TYPES is frozen and lists all 20 schema types', () => {
  assert.equal(Object.isFrozen(SUPPORTED_TYPES), true);
  for (const name of [
    'string', 'number', 'boolean', 'url', 'uri', 'email', 'port',
    'integer', 'float', 'json', 'enum', 'enum-i', 'hostname', 'host',
    'ip', 'uuid', 'duration', 'semver', 'base64', 'hex'
  ]) {
    assert.equal(SUPPORTED_TYPES.includes(name), true);
  }
});

test('type predicates safely return false for non-string inputs (F053)', () => {
  const badInputs = [null, undefined, 42, true, {}, [], Symbol('x')];
  for (const predicate of [
    isNumber, isInteger, isBoolean, isUrl, isUri, isEmail, isPort,
    isJson, isHostname, isIp, isUuid, isDuration, isSemver, isBase64, isHex
  ]) {
    for (const input of badInputs) {
      assert.equal(predicate(input), false);
    }
  }
  assert.equal(isEmpty(undefined), true);
  assert.equal(isEmpty(null), true);
  assert.equal(isEmpty('   '), true);
  assert.equal(isEmpty('a'), false);
});

test('validates numeric, integer, float, boolean, port, email, and url edge cases', () => {
  assert.equal(isNumber('42'), true);
  assert.equal(isNumber('-0.25'), true);
  assert.equal(isNumber('.5'), true);
  assert.equal(isNumber(' 42 '), false);
  assert.equal(isNumber('Infinity'), false);
  assert.equal(isNumber('NaN'), false);

  assert.equal(isInteger('0'), true);
  assert.equal(isInteger('-42'), true);
  assert.equal(isInteger('-0'), false);
  assert.equal(isInteger('9007199254740993'), false);
  assert.equal(isInteger('1e5'), false);

  assert.equal(isBoolean('TRUE'), true);
  assert.equal(isBoolean('False'), true);
  assert.equal(isBoolean('1'), false);

  assert.equal(isPort('1'), true);
  assert.equal(isPort('65535'), true);
  assert.equal(isPort('0'), false);
  assert.equal(isPort('00080'), false);
  assert.equal(isPort('65536'), false);

  assert.equal(isEmail('user.name+tag@sub.example.com'), true);
  assert.equal(isEmail('a..b@example.com'), false);
  assert.equal(isEmail('.a@example.com'), false);
  assert.equal(isEmail('a.@example.com'), false);
  assert.equal(isEmail('a@.example.com'), false);
  assert.equal(isEmail('a@example.com.'), false);
  assert.equal(isEmail('a@localhost'), false);

  assert.equal(isUrl('https://example.com:8443/path?x=1#frag'), true);
  assert.equal(isUrl('http://localhost:3000'), true);
  assert.equal(isUrl('HTTP://EXAMPLE.COM'), true);
  assert.equal(isUrl('http'), false);
  assert.equal(isUrl('a:b'), false);
  assert.equal(isUrl('postgresql://localhost/db'), false);
  assert.equal(isUrl('https://example.com/with space'), false);
});

test('validates uri and uri(scheme1,scheme2,...) types (BUG-07)', () => {
  assert.equal(isUri('postgresql://user:pass@localhost:5432/app'), true);
  assert.equal(isUri('mongodb+srv://cluster.example.net/db'), true);
  assert.equal(isUri('redis://localhost:6379/0'), true);
  assert.equal(isUri('file:./dev.db'), true);
  assert.equal(isUri('not a uri'), false);
  assert.equal(isUri(':missing-scheme'), false);
  assert.equal(isUri('postgres:'), false);
  assert.equal(isUri('postgresql://user:pass@localhost/db', ['postgres', 'postgresql']), true);
  assert.equal(isUri('mysql://localhost/db', ['postgres', 'postgresql']), false);

  assert.equal(checkType('postgresql://u:p@localhost/db', 'uri'), null);
  assert.equal(checkType('postgresql://u:p@localhost/db', 'uri(postgres,postgresql)'), null);
  assert.match(checkType('mysql://localhost/db', 'uri(postgres,postgresql)'), /Expected a valid URI with scheme/);
  assert.equal(validateTypeSpec('uri()'), 'Invalid uri scheme list');
  assert.equal(validateTypeSpec('uri(123bad)'), 'Invalid uri scheme list');
});

test('validates hostname, host, ip, uuid, duration, semver, base64, hex, json shapes, and enum-i', () => {
  assert.equal(isHostname('api.example.com'), true);
  assert.equal(isHostname('localhost'), true);
  assert.equal(isHostname('127.0.0.1'), true);
  assert.equal(isHostname('[::1]'), true);
  assert.equal(isHostname('-bad-.example.com'), false);
  assert.equal(checkType('api.example.com', 'hostname'), null);
  assert.equal(checkType('localhost', 'host'), null);

  assert.equal(isIp('192.168.1.1'), true);
  assert.equal(isIp('192.168.1.1', 'v4'), true);
  assert.equal(isIp('192.168.1.1', 'v6'), false);
  assert.equal(isIp('2001:db8::1', 'v6'), true);
  assert.equal(checkType('192.168.1.1', 'ip(v4)'), null);
  assert.match(checkType('192.168.1.1', 'ip(v6)'), /Expected a valid IPv6 address/);
  assert.equal(validateTypeSpec('ip(v5)'), 'Invalid ip version');

  assert.equal(isUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(checkType('550e8400-e29b-41d4-a716-446655440000', 'uuid'), null);

  assert.equal(isDuration('500ms'), true);
  assert.equal(isDuration('30s'), true);
  assert.equal(isDuration('1.5h'), true);
  assert.equal(isDuration('7d'), true);
  assert.equal(isDuration('30w'), false);
  assert.equal(checkType('5m', 'duration'), null);

  assert.equal(isSemver('1.2.3'), true);
  assert.equal(isSemver('2.0.0-alpha.1+build.4'), true);
  assert.equal(isSemver('01.2.3'), false);
  assert.equal(checkType('1.2.3', 'semver'), null);

  assert.equal(isBase64('Zg=='), true);
  assert.equal(isBase64('Zm8='), true);
  assert.equal(isBase64('Zm9v'), true);
  assert.equal(isBase64('SGVsbG8='), true);
  assert.equal(isBase64('abc_def-'), true);
  assert.equal(isBase64('A='), false);
  assert.equal(isBase64('a'), false);
  assert.equal(isBase64('Zg==='), false);
  assert.equal(isBase64('Z=g='), false);
  assert.equal(isBase64('ab+c/d-e'), false);
  assert.equal(isBase64('===invalid'), false);
  assert.equal(checkType('Zg==', 'base64'), null);
  assert.equal(checkType('A=', 'base64'), 'Expected valid base64');

  assert.equal(isHex('deadbeef0123456789ABCDEF'), true);
  assert.equal(isHex('xyz'), false);
  assert.equal(checkType('deadbeef', 'hex'), null);
  assert.equal(checkType('xyz', 'hex'), 'Expected a hexadecimal value');

  assert.equal(checkType('bad host', 'hostname'), 'Expected a valid hostname');
  assert.equal(checkType('not-an-ip', 'ip'), 'Expected a valid IP address');
  assert.equal(checkType('not-uuid', 'uuid'), 'Expected a valid UUID');
  assert.equal(checkType('30w', 'duration'), 'Expected a duration such as 500ms, 30s, 5m, 2h, or 7d');
  assert.equal(checkType('01.2.3', 'semver'), 'Expected a valid semantic version');
  assert.equal(checkType('10', 'integer(1,5)'), 'Expected integer between 1 and 5');
  assert.equal(checkType('-2.5', 'float(0,1)'), 'Expected float between 0 and 1');
  assert.equal(checkType('100', 'number(1,10)'), 'Expected number between 1 and 10');

  assert.equal(checkType('{"a":1}', 'json(object)'), null);
  assert.equal(checkType('[1,2]', 'json(object)'), 'Expected a JSON object');
  assert.equal(checkType('null', 'json(object)'), 'Expected a JSON object');
  assert.equal(checkType('[1,2]', 'json(array)'), null);
  assert.equal(checkType('{"a":1}', 'json(array)'), 'Expected a JSON array');
  assert.equal(validateTypeSpec('json(string)'), 'Invalid json shape');

  assert.equal(isJson('   '), false);
  assert.equal(isJson('true'), true);
  assert.equal(isJson(' true \n'), true);
  assert.equal(isJson('true_story'), false);
  assert.equal(isJson('false'), true);
  assert.equal(isJson('falsehood'), false);
  assert.equal(isJson('null'), true);
  assert.equal(isJson('not_json'), false);
  assert.equal(isJson(' 42.5e-2 '), true);
  assert.equal(isJson('-0'), true);
  assert.equal(isJson('123abc'), false);
  assert.equal(isJson('01'), false);
  assert.equal(isJson('hello'), false);

  assert.equal(checkType('PROD', 'enum-i(dev,test,prod)'), null);
  assert.match(checkType('staging', 'enum-i(dev,test,prod)'), /Expected one of: dev, test, prod/);
});

test('parseTypeSpec handles malformed syntax and caches parsed specs safely', () => {
  assert.match(validateTypeSpec('string()'), /does not accept arguments/);
  assert.match(validateTypeSpec('enum()'), /requires at least one value/);
  assert.match(validateTypeSpec('enum(a,b'), /Unknown schema type/);
  assert.match(validateTypeSpec('integer(1,(2))'), /Unknown schema type/);
  assert.match(validateTypeSpec('integer(1,2)extra'), /Unknown schema type/);
  assert.match(validateTypeSpec('float(1,Infinity)'), /Invalid float range/);

  const first = parseTypeSpec('integer(1,10)');
  const second = parseTypeSpec('integer(1,10)');
  assert.equal(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.args), true);

  // Trigger cache eviction (> 512 distinct type specs) without error
  for (let i = 0; i < 530; i += 1) {
    assert.equal(parseTypeSpec(`integer(0,${i})`).baseType, 'integer');
  }
});
