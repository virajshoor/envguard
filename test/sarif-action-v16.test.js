const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { formatSarif } = require('../lib/reporter');
const { makeTempDir, writeFile, runCliInProcess, assertNotContainsSecret } = require('./helpers-v16');

function sarifUri(filePath) {
  return encodeURI(String(filePath).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

test('formatSarif emits valid SARIF 2.1.0 with deduplicated rules and only failures and warnings', () => {
  const secret = 'raw-secret-in-sarif-reason';
  const output = formatSarif([
    { key: 'PASS_KEY', type: 'string', pass: true, severity: 'info', code: 'OK', reason: 'OK' },
    { key: 'FAIL_A', type: 'port', pass: false, severity: 'info', code: 'INVALID_TYPE', ruleKind: 'rule', lineNumber: 4, reason: 'bad port' },
    { key: 'FAIL_B', type: 'port', pass: false, severity: 'info', code: 'INVALID_TYPE', ruleKind: 'rule', line: 8, reason: 'bad port again' },
    { key: 'WARN_A', type: 'string', pass: true, severity: 'warning', code: 'DEPRECATED', ruleKind: 'rule', reason: 'deprecated' },
    { key: 'SCHEMA_BAD', type: 'schema', pass: false, severity: 'info', code: 'INVALID_SCHEMA', ruleKind: 'schema', lineNumber: 2, reason: 'bad schema' },
    { key: 'SECRET_KEY', type: 'string', pass: false, severity: 'info', code: 'PATTERN_MISMATCH', ruleKind: 'rule', value: secret, reason: `value ${secret} mismatched` }
  ], {
    envPath: 'configs/my env#file?.env',
    schemaPath: 'schemas/app schema.env.schema'
  });

  const document = JSON.parse(output);
  assert.equal(document.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
  assert.equal(document.version, '2.1.0');
  assert.equal(document.runs.length, 1);
  assert.equal(document.runs[0].tool.driver.name, 'envguard');
  assert.equal(typeof document.runs[0].tool.driver.version, 'string');
  assert.equal(document.runs[0].tool.driver.informationUri, 'https://github.com/virajshoor/envguard');

  const rules = document.runs[0].tool.driver.rules;
  assert.deepEqual(rules.map((rule) => rule.id), ['INVALID_TYPE', 'DEPRECATED', 'INVALID_SCHEMA', 'PATTERN_MISMATCH']);
  assert.equal(rules.length, new Set(rules.map((rule) => rule.id)).size, 'rules must be deduplicated');

  const results = document.runs[0].results;
  assert.equal(results.length, 5);
  assert.deepEqual(results.map((result) => result.level), ['error', 'error', 'warning', 'error', 'error']);
  assert.equal(results.some((result) => result.ruleId === 'OK'), false);
  assert.equal(results[0].locations[0].physicalLocation.region.startLine, 4);
  assert.equal(results[1].locations[0].physicalLocation.region.startLine, 8);
  assert.equal(results[3].locations[0].physicalLocation.region.startLine, 2);

  assert.equal(results[0].locations[0].physicalLocation.artifactLocation.uri, 'configs/my%20env%23file%3F.env');
  assert.equal(results[3].locations[0].physicalLocation.artifactLocation.uri, 'schemas/app%20schema.env.schema');
  assert.equal(results[4].message.text.includes(secret), false);
  assert.match(results[4].message.text, /\[redacted\]/);
  assertNotContainsSecret(output, secret);
});

test('formatSarif normalizes Windows separators, handles malformed input, and supports compact output', () => {
  const document = JSON.parse(formatSarif([
    { key: 'A', pass: false, code: 'X', reason: 'bad' },
    null,
    { pass: true, severity: 'warning', reason: 'warning without key' }
  ], {
    envPath: 'C:\\work dir\\env#1?.env',
    pretty: false
  }));

  const uri = document.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri;
  assert.equal(uri, 'C:/work%20dir/env%231%3F.env');
  assert.equal(document.runs[0].results.length, 3, 'malformed null entries still become robust findings');
  assert.equal(document.runs[0].results[2].level, 'warning');
  assert.deepEqual(JSON.parse(formatSarif(null)).runs[0].results, []);
  assert.equal(formatSarif([], { pretty: false }).includes('\n'), false);
});

function writeSarifCliFixture(t) {
  const dir = makeTempDir(t, 'envguard-sarif-cli-');
  const env = writeFile(dir, 'base env.env', 'PORT=banana\nOLD_KEY=legacy\n');
  const override = writeFile(dir, 'override#env.env', 'PORT=not-a-port\n');
  const schema = writeFile(dir, 'app schema.env.schema', 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove\n');
  return { dir, env, override, schema };
}

test('CLI check --format sarif emits a complete SARIF document for a single env file', (t) => {
  const fixture = writeSarifCliFixture(t);
  const result = runCliInProcess(['check', '--env', fixture.env, '--schema', fixture.schema, '--format', 'sarif'], fixture.dir, {});

  assert.equal(result.code, 1);
  assert.equal(result.stderr, '');
  const document = JSON.parse(result.stdout);
  assert.equal(document.version, '2.1.0');
  assert.equal(document.runs[0].results.length, 2);
  assert.deepEqual(document.runs[0].results.map((item) => item.level).sort(), ['error', 'warning']);
  assert.equal(document.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, sarifUri(fixture.env));
});

test('CLI check --format sarif uses the last layered env file as the primary artifact', (t) => {
  const fixture = writeSarifCliFixture(t);
  const result = runCliInProcess([
    'check',
    '--env', fixture.env,
    '--env', fixture.override,
    '--schema', fixture.schema,
    '--format', 'sarif'
  ], fixture.dir, {});

  assert.equal(result.code, 1);
  const document = JSON.parse(result.stdout);
  const uris = new Set(document.runs[0].results.map((item) => item.locations[0].physicalLocation.artifactLocation.uri));
  assert.deepEqual([...uris], [sarifUri(fixture.override)]);
});

test('CLI check --format sarif uses process.env as the artifact for --process-env alone', (t) => {
  const dir = makeTempDir(t, 'envguard-sarif-process-');
  const schema = writeFile(dir, 'app.schema', 'PORT:port:required:Port\n');
  const result = runCliInProcess([
    'check', '--schema', schema, '--process-env', '--format', 'sarif'
  ], dir, { PORT: 'invalid' });

  assert.equal(result.code, 1);
  const document = JSON.parse(result.stdout);
  assert.equal(document.runs[0].results[0].ruleId, 'INVALID_TYPE');
  assert.equal(document.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'process.env');
});

test('release workflow is tag-safe, trusted-publishing ready, and extracts changelog before publish', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');

  assert.match(workflow, /^permissions:\n {2}contents: write\n {2}id-token: write/m);
  assert.match(workflow, /tags:\n {6}- 'v\*\.\*\.\*'/);
  assert.match(workflow, /npm install --global npm@11\.21\.3/);
  assert.match(workflow, /tag_version="\$\{GITHUB_REF_NAME#v\}"/);
  assert.match(workflow, /if \[ "\$tag_version" != "\$package_version" \]/);
  assert.match(workflow, /CHANGELOG\.md does not contain a section/);
  assert.match(workflow, /npm publish --provenance --access public/);
  assert.match(workflow, /gh release create/);

  const tagCheck = workflow.indexOf('Verify tag matches package version');
  const tests = workflow.indexOf('Run tests');
  const coverage = workflow.indexOf('Enforce coverage');
  const lint = workflow.indexOf('Run lint');
  const smoke = workflow.indexOf('Run smoke check');
  const pack = workflow.indexOf('Verify package contents');
  const extract = workflow.indexOf('Extract release notes');
  const publish = workflow.indexOf('Publish to npm with provenance');
  const release = workflow.indexOf('Create GitHub Release');
  assert.ok(tagCheck !== -1 && tests !== -1 && coverage !== -1 && lint !== -1 && smoke !== -1 && pack !== -1 && extract !== -1 && publish !== -1 && release !== -1);
  assert.ok(tagCheck < tests && tests < coverage && coverage < lint && lint < smoke && smoke < pack && pack < extract, 'verification must precede release-note extraction');
  assert.ok(extract < publish, 'changelog extraction must happen before npm publish');
  assert.ok(publish < release, 'npm publish must happen before GitHub Release creation');
});

test('pre-commit hooks validate schemas and run strict secret hygiene without filename-dependent behavior', () => {
  const hooks = fs.readFileSync(path.join(__dirname, '..', '.pre-commit-hooks.yaml'), 'utf8').replace(/\r\n/g, '\n');

  assert.match(hooks, /id: envguard-validate-schema/);
  assert.match(hooks, /entry: envguard validate-schema/);
  assert.equal(hooks.includes("files: '\\.env\\.schema(\\..+)?$'"), true);
  assert.match(hooks, /id: envguard-check/);
  assert.match(hooks, /entry: envguard check --strict --secrets/);
  assert.equal((hooks.match(/language: node/g) || []).length, 2);
  assert.equal((hooks.match(/pass_filenames: false/g) || []).length, 2);
});
