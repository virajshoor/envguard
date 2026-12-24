const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  SchemaParseError,
  parseSchemaContent,
  parseSchemaFile,
  getConditions
} = require('../lib/parser');
const { makeTempDir, writeFile } = require('./helpers-v16');

function assertSchemaErrorCode(fn, code) {
  let captured;
  assert.throws(
    fn,
    (error) => {
      captured = error;
      return error instanceof SchemaParseError && error.code === code;
    },
    `Expected SchemaParseError with code ${code}`
  );
  return captured;
}

test('parseSchemaFile resolves disk, monorepo-relative, nested, quoted, and space-containing includes', (t) => {
  const dir = makeTempDir(t, 'envguard-include-disk-');
  writeFile(dir, 'shared/base.schema', [
    'PORT:port:required:Shared port:default=3000',
    'HOST:string:optional:Shared host',
    '@include:../common/nested.schema',
    ''
  ].join('\n'));
  writeFile(dir, 'common/nested.schema', 'NESTED_KEY:string:required:Nested key\n');
  writeFile(dir, 'shared/space dir/quoted include.schema', 'QUOTED_KEY:string:required:Quoted include\n');
  const root = writeFile(dir, 'service/app.schema', [
    '@include:"../shared/base.schema"',
    '@include:"../shared/space dir/quoted include.schema"',
    'SERVICE_KEY:string:required:Service key',
    ''
  ].join('\n'));

  const schema = parseSchemaFile(root);
  assert.equal(schema.PORT.defaultValue, '3000');
  assert.equal(schema.HOST.description, 'Shared host');
  assert.equal(schema.NESTED_KEY.required, true);
  assert.equal(schema.QUOTED_KEY.required, true);
  assert.equal(schema.SERVICE_KEY.required, true);
});

test('local schema rules override included rules whether declared before or after @include', (t) => {
  const dir = makeTempDir(t, 'envguard-include-overrides-');
  writeFile(dir, 'base.schema', [
    'BEFORE:string:optional:Included before',
    'AFTER:string:optional:Included after',
    'BASE_ONLY:string:optional:Base only',
    ''
  ].join('\n'));
  const beforeFirst = writeFile(dir, 'before-first.schema', [
    'BEFORE:string:optional:Local before',
    '@include:./base.schema',
    'AFTER:string:optional:Local after',
    ''
  ].join('\n'));

  const schema = parseSchemaFile(beforeFirst);
  assert.equal(schema.BEFORE.description, 'Local before');
  assert.equal(schema.AFTER.description, 'Local after');
  assert.equal(schema.BASE_ONLY.description, 'Base only');

  const afterFirst = writeFile(dir, 'after-first.schema', [
    '@include:./base.schema',
    'AFTER:string:optional:Local after wins',
    ''
  ].join('\n'));
  const afterSchema = parseSchemaFile(afterFirst);
  assert.equal(afterSchema.AFTER.description, 'Local after wins');
});

test('a later include overrides an earlier include while local duplicates still throw', (t) => {
  const dir = makeTempDir(t, 'envguard-include-include-order-');
  writeFile(dir, 'first.schema', 'MODE:string:optional:First include\nFIRST_ONLY:string:optional:First\n');
  writeFile(dir, 'second.schema', 'MODE:string:optional:Second include\nSECOND_ONLY:string:optional:Second\n');
  const root = writeFile(dir, 'root.schema', '@include:first.schema\n@include:second.schema\n');

  const schema = parseSchemaFile(root);
  assert.equal(schema.MODE.description, 'Second include');
  assert.equal(schema.FIRST_ONLY.description, 'First');
  assert.equal(schema.SECOND_ONLY.description, 'Second');

  writeFile(dir, 'bad-include.schema', 'DUP:string:optional:One\nDUP:string:optional:Two\n');
  const badRoot = writeFile(dir, 'bad-root.schema', '@include:bad-include.schema\n');
  assert.throws(() => parseSchemaFile(badRoot), /Duplicate schema key on line 2: DUP/);

  writeFile(dir, 'fine.schema', 'DUP:string:optional:Included\n');
  const badLocal = writeFile(dir, 'bad-local.schema', 'DUP:string:optional:Local\n@include:fine.schema\nDUP:string:optional:Local duplicate\n');
  assert.throws(() => parseSchemaFile(badLocal), /Duplicate schema key on line 3: DUP/);
});

test('include composition merges and deduplicates cross-file conditional rules after all keys are known', (t) => {
  const dir = makeTempDir(t, 'envguard-include-conditions-');
  writeFile(dir, 'base.schema', [
    'NODE_ENV:string:required:Environment',
    'SENTRY_DSN:string:optional:Sentry',
    '@require-if:NODE_ENV=production:SENTRY_DSN:Need Sentry',
    '@require-if:NODE_ENV=production:FORWARD_DECLARED:Forward references are merged first',
    ''
  ].join('\n'));
  writeFile(dir, 'extra.schema', [
    'EXTRA:string:optional:Extra',
    '@require-if:NODE_ENV=production:SENTRY_DSN:Need Sentry',
    '@require-if-present:EXTRA:SENTRY_DSN:Extra needs Sentry',
    ''
  ].join('\n'));
  const root = writeFile(dir, 'root.schema', [
    '@include:base.schema',
    '@include:extra.schema',
    'FORWARD_DECLARED:string:optional:Declared in root',
    '@require-if-present:EXTRA:SENTRY_DSN:Extra needs Sentry',
    ''
  ].join('\n'));

  const schema = parseSchemaFile(root);
  const conditions = getConditions(schema);
  const signatures = conditions.map((condition) => JSON.stringify([
    condition.type,
    condition.sourceKey,
    condition.expectedValue,
    condition.targetKey,
    condition.keys,
    condition.reason
  ]));
  assert.equal(new Set(signatures).size, signatures.length, 'duplicate conditional rules must be deduplicated');
  assert.equal(conditions.filter((condition) => condition.reason === 'Need Sentry').length, 1);
  assert.equal(conditions.filter((condition) => condition.reason === 'Extra needs Sentry').length, 1);
  assert.equal(conditions.some((condition) => condition.targetKey === 'FORWARD_DECLARED'), true);

  writeFile(dir, 'dangling-base.schema', [
    'NODE_ENV:string:required:Environment',
    '@require-if:NODE_ENV=production:NOWHERE:Missing target',
    ''
  ].join('\n'));
  const danglingRoot = writeFile(dir, 'dangling-root.schema', '@include:dangling-base.schema\n');
  assert.throws(
    () => parseSchemaFile(danglingRoot),
    /Conditional rule references undeclared target key: NOWHERE on schema line 2/
  );
});

test('include cycle detection covers direct, mutual, and symlink cycles', (t) => {
  const dir = makeTempDir(t, 'envguard-include-cycles-');
  const self = writeFile(dir, 'self.schema', '@include:self.schema\n');
  const direct = assertSchemaErrorCode(() => parseSchemaFile(self), 'SCHEMA_INCLUDE_CYCLE');
  assert.match(direct.message, /Circular @include detected/);

  writeFile(dir, 'a.schema', '@include:b.schema\n');
  writeFile(dir, 'b.schema', '@include:a.schema\n');
  const mutual = assertSchemaErrorCode(() => parseSchemaFile(path.join(dir, 'a.schema')), 'SCHEMA_INCLUDE_CYCLE');
  assert.match(mutual.message, /Circular @include detected/);

  if (process.platform !== 'win32') {
    const real = writeFile(dir, 'real.schema', '@include:link.schema\n');
    fs.symlinkSync(real, path.join(dir, 'link.schema'));
    const symlink = assertSchemaErrorCode(() => parseSchemaFile(real), 'SCHEMA_INCLUDE_CYCLE');
    assert.match(symlink.message, /Circular @include detected/);
  } else {
    try {
      const real = writeFile(dir, 'real.schema', '@include:link.schema\n');
      fs.symlinkSync(real, path.join(dir, 'link.schema'));
      assertSchemaErrorCode(() => parseSchemaFile(real), 'SCHEMA_INCLUDE_CYCLE');
    } catch (error) {
      if (!error || (error.code !== 'EPERM' && error.code !== 'EACCES')) {
        throw error;
      }
    }
  }
});

test('maxIncludeDepth limits nested includes and invalid values throw TypeError', (t) => {
  const dir = makeTempDir(t, 'envguard-include-depth-');
  writeFile(dir, 'leaf.schema', 'LEAF:string:required:Leaf\n');
  writeFile(dir, 'level2.schema', '@include:leaf.schema\n');
  writeFile(dir, 'level1.schema', '@include:level2.schema\n');
  const root = writeFile(dir, 'root.schema', '@include:level1.schema\n');

  const deep = parseSchemaFile(root, { maxIncludeDepth: 3 });
  assert.equal(deep.LEAF.required, true);
  assert.throws(() => parseSchemaFile(root, { maxIncludeDepth: 2 }), /@include depth exceeds maximum of 2/);
  assert.throws(() => parseSchemaFile(root, { maxIncludeDepth: 0 }), /@include depth exceeds maximum of 0/);

  for (const invalid of [-1, 1.5, '2', null, NaN]) {
    assert.throws(() => parseSchemaFile(root, { maxIncludeDepth: invalid }), TypeError);
    assert.throws(() => parseSchemaFile(root, { maxIncludeDepth: invalid }), /non-negative integer/);
  }
});

test('rootDir confines disk includes and reports outside-root escapes before reading them', (t) => {
  const dir = makeTempDir(t, 'envguard-include-rootdir-');
  const rootDir = path.join(dir, 'root');
  fs.mkdirSync(rootDir, { recursive: true });
  writeFile(dir, 'outside.schema', 'OUTSIDE:string:required:Outside\n');
  const directEscape = writeFile(rootDir, 'direct.schema', '@include:../outside.schema\n');

  const direct = assertSchemaErrorCode(
    () => parseSchemaFile(directEscape, { rootDir }),
    'SCHEMA_INCLUDE_OUTSIDE_ROOT'
  );
  assert.match(direct.message, /resolves outside rootDir/);

  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(dir, 'outside.schema'), path.join(rootDir, 'escape-link.schema'));
    const symlinkRoot = writeFile(rootDir, 'symlink.schema', '@include:escape-link.schema\n');
    assertSchemaErrorCode(() => parseSchemaFile(symlinkRoot, { rootDir }), 'SCHEMA_INCLUDE_OUTSIDE_ROOT');
  } else {
    try {
      fs.symlinkSync(path.join(dir, 'outside.schema'), path.join(rootDir, 'escape-link.schema'));
      const symlinkRoot = writeFile(rootDir, 'symlink.schema', '@include:escape-link.schema\n');
      assertSchemaErrorCode(() => parseSchemaFile(symlinkRoot, { rootDir }), 'SCHEMA_INCLUDE_OUTSIDE_ROOT');
    } catch (error) {
      if (!error || (error.code !== 'EPERM' && error.code !== 'EACCES')) {
        throw error;
      }
    }
  }

  writeFile(rootDir, 'inside.schema', 'INSIDE:string:required:Inside\n');
  const okRoot = writeFile(rootDir, 'ok.schema', '@include:inside.schema\n');
  assert.equal(parseSchemaFile(okRoot, { rootDir }).INSIDE.required, true);
});

test('rootDir is enforced before resolveInclude is invoked for outside-root virtual paths', (t) => {
  const dir = makeTempDir(t, 'envguard-include-callback-root-');
  const rootDir = path.join(dir, 'root');
  const baseDir = path.join(rootDir, 'schemas');
  fs.mkdirSync(baseDir, { recursive: true });
  let calls = 0;

  const error = assertSchemaErrorCode(
    () => parseSchemaContent('@include:../../outside.schema\n', {
      baseDir,
      rootDir,
      resolveInclude() {
        calls += 1;
        return 'OUTSIDE:string:required:Outside\n';
      }
    }),
    'SCHEMA_INCLUDE_OUTSIDE_ROOT'
  );
  assert.match(error.message, /resolves outside rootDir/);
  assert.equal(calls, 0, 'resolveInclude must not be invoked for an outside-root path');

  const inside = parseSchemaContent('@include:inside.schema\n', {
    baseDir,
    rootDir,
    resolveInclude(includePath, fromDir) {
      calls += 1;
      assert.equal(includePath, 'inside.schema');
      assert.equal(fromDir, baseDir);
      return 'INSIDE:string:required:Inside\n';
    }
  });
  assert.equal(inside.INSIDE.required, true);
  assert.equal(calls, 1);
});

test('missing includes use SCHEMA_INCLUDE_NOT_FOUND and preserve path context', (t) => {
  const dir = makeTempDir(t, 'envguard-include-missing-');
  const root = writeFile(dir, 'root.schema', '@include:no-such-include.schema\n');
  const error = assertSchemaErrorCode(() => parseSchemaFile(root), 'SCHEMA_INCLUDE_NOT_FOUND');
  assert.match(error.message, /@include file not found on schema line 1: no-such-include\.schema/);
  assert.ok(error.message.includes('no-such-include.schema'));
});

test('@include requires parseSchemaFile, baseDir, or resolveInclude when parsing content', () => {
  assert.throws(
    () => parseSchemaContent('@include:shared.schema\n'),
    /@include on schema line 1 requires parseSchemaFile\(\) or options\.baseDir \/ options\.resolveInclude/
  );
  assert.throws(
    () => parseSchemaContent('@include:shared.schema\n', { resolveInclude: 'not-a-function' }),
    TypeError
  );
  assert.throws(
    () => parseSchemaContent('@include:\n', { baseDir: process.cwd() }),
    /include path is empty/
  );
});

test('in-memory resolveInclude supports strings and object descriptors with nested relative bases', () => {
  const virtual = new Map([
    ['shared', 'PORT:port:required:Port\n@include:nested\n'],
    ['nested', 'NESTED:string:optional:Nested\n']
  ]);
  const calls = [];
  const schema = parseSchemaContent('@include:shared\nSERVICE:string:required:Service\n', {
    baseDir: process.cwd(),
    resolveInclude(includePath, fromDir) {
      calls.push([includePath, fromDir]);
      if (includePath === 'nested') {
        return {
          content: virtual.get(includePath),
          id: 'virtual/nested.schema',
          baseDir: path.join('virtual', 'nested-base')
        };
      }
      return {
        content: virtual.get(includePath),
        id: `virtual/${includePath}.schema`,
        baseDir: path.join('virtual', 'base')
      };
    }
  });

  assert.equal(schema.PORT.required, true);
  assert.equal(schema.NESTED_KEY, undefined);
  assert.equal(schema.NESTED.required, false);
  assert.equal(schema.SERVICE.required, true);
  assert.deepEqual(calls.map((entry) => entry[0]), ['shared', 'nested']);

  const stringOnly = parseSchemaContent('@include:shared\n', {
    baseDir: process.cwd(),
    resolveInclude() {
      return 'ONLY:string:required:Only\n';
    }
  });
  assert.equal(stringOnly.ONLY.required, true);
});

test('in-memory resolveInclude rejects invalid return shapes and propagates callback errors', () => {
  for (const result of [undefined, null, 42, true, [], { content: 42 }, { id: 'x' }]) {
    assert.throws(
      () => parseSchemaContent('@include:shared\n', {
        baseDir: process.cwd(),
        resolveInclude: () => result
      }),
      /Invalid @include resolution/
    );
  }

  const boom = new Error('virtual backend failed');
  assert.throws(
    () => parseSchemaContent('@include:shared\n', {
      baseDir: process.cwd(),
      resolveInclude() {
        throw boom;
      }
    }),
    (error) => error === boom
  );
});

test('virtual include cycles use caller-provided ids for reliable detection', () => {
  assertSchemaErrorCode(
    () => parseSchemaContent('@include:a\n', {
      baseDir: process.cwd(),
      resolveInclude(includePath) {
        return {
          content: includePath === 'a' ? '@include:b\n' : '@include:a\n',
          id: `mem://${includePath}`,
          baseDir: 'mem://'
        };
      }
    }),
    'SCHEMA_INCLUDE_CYCLE'
  );
});
