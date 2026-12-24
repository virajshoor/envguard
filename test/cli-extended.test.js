const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runCli, closestMatch } = require('../lib/cli');

function execInProcess(argv, cwd, env = {}) {
  const stdout = [];
  const stderr = [];
  const code = runCli(argv, { stdout, stderr, cwd, env });
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
}

test('supports --version, presets, validate-schema, diff, compact, github, quiet, --no-color, and --fail-on-warnings JSON consistency', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-ext-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ver = execInProcess(['--version'], dir);
  assert.equal(ver.code, 0);
  assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+/);

  const presetsHuman = execInProcess(['presets'], dir);
  assert.equal(presetsHuman.code, 0);
  assert.match(presetsHuman.stdout, /Available presets:/);
  assert.match(presetsHuman.stdout, /redis/);

  const presetsJson = execInProcess(['presets', '--json'], dir);
  assert.equal(presetsJson.code, 0);
  assert.equal(JSON.parse(presetsJson.stdout).presets.length >= 13, true);

  const envPath = path.join(dir, '.env');
  const schemaPath = path.join(dir, '.env.schema');
  fs.writeFileSync(envPath, 'PORT=3000\nOLD_KEY=legacy\nEXTRA_KEY=1\n', 'utf8');
  fs.writeFileSync(schemaPath, 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove me\nMISSING_KEY:string:optional:Missing\n', 'utf8');

  const valSchemaOk = execInProcess(['validate-schema', '--schema', schemaPath], dir);
  assert.equal(valSchemaOk.code, 0);
  assert.match(valSchemaOk.stdout, /Schema is valid/);

  const badSchemaPath = path.join(dir, '.env.bad.schema');
  fs.writeFileSync(badSchemaPath, 'PORT:port:optional:Port:default=banana\n', 'utf8');
  const valSchemaBadJson = execInProcess(['validate-schema', '--schema', badSchemaPath, '--json'], dir);
  assert.equal(valSchemaBadJson.code, 1);
  assert.equal(JSON.parse(valSchemaBadJson.stdout).valid, false);
  const valSchemaBadHuman = execInProcess(['validate-schema', '--schema', badSchemaPath], dir);
  assert.equal(valSchemaBadHuman.code, 1);
  assert.match(valSchemaBadHuman.stdout, /Invalid schema default/);

  const brokenSyntaxPath = path.join(dir, '.env.syntax.schema');
  fs.writeFileSync(brokenSyntaxPath, 'BAD_LINE\n', 'utf8');
  const valSchemaSyntax = execInProcess(['validate-schema', '--schema', brokenSyntaxPath], dir);
  assert.equal(valSchemaSyntax.code, 1);
  assert.match(valSchemaSyntax.stderr, /Schema validation failed/);

  const diffJson = execInProcess(['diff', '--env', envPath, '--schema', schemaPath, '--json'], dir);
  assert.equal(diffJson.code, 1);
  const diffPayload = JSON.parse(diffJson.stdout);
  assert.deepEqual(diffPayload.missing, ['MISSING_KEY']);
  assert.deepEqual(diffPayload.extra, ['EXTRA_KEY']);
  assert.deepEqual(diffPayload.matched, ['OLD_KEY', 'PORT']);

  const diffHuman = execInProcess(['diff', '--env', envPath, '--schema', schemaPath], dir);
  assert.equal(diffHuman.code, 1);
  assert.match(diffHuman.stdout, /MISSING MISSING_KEY/);
  assert.match(diffHuman.stdout, /EXTRA EXTRA_KEY/);

  const matchedEnvPath = path.join(dir, '.env.matched');
  fs.writeFileSync(matchedEnvPath, 'PORT=3000\nOLD_KEY=legacy\nMISSING_KEY=present\n', 'utf8');
  const diffClean = execInProcess(['diff', '--env', matchedEnvPath, '--schema', schemaPath], dir);
  assert.equal(diffClean.code, 0);
  assert.match(diffClean.stdout, /No differences\. 3 keys matched\./);

  const diffMissing = execInProcess(['diff', '--env', 'missing.env', '--schema', schemaPath], dir);
  assert.equal(diffMissing.code, 1);
  assert.match(diffMissing.stderr, /Diff failed/);

  const compact = execInProcess(['check', '--env', envPath, '--schema', schemaPath, '--format', 'compact', '--quiet'], dir);
  assert.equal(compact.code, 0);
  assert.match(compact.stdout, /WARN OLD_KEY/);
  assert.equal(compact.stdout.includes('PASS PORT'), false);

  const noColor = execInProcess(['check', '--env', envPath, '--schema', schemaPath, '--no-color'], dir);
  assert.equal(noColor.code, 0);
  assert.equal(noColor.stdout.includes('\x1b['), false);

  const gh = execInProcess(['check', '--env', envPath, '--schema', schemaPath, '--format', 'github', '--strict'], dir);
  assert.equal(gh.code, 1);
  assert.match(gh.stdout, /::warning::OLD_KEY/);
  assert.match(gh.stdout, /::error::EXTRA_KEY/);

  // Consistent --fail-on-warnings across exit code, human summary, and JSON payload
  const failWarnHuman = execInProcess(['check', '--env', envPath, '--schema', schemaPath, '--fail-on-warnings'], dir);
  assert.equal(failWarnHuman.code, 1);
  assert.match(failWarnHuman.stdout, /--fail-on-warnings/);

  const failWarnJson = execInProcess(['check', '--env', envPath, '--schema', schemaPath, '--fail-on-warnings', '--format=json'], dir);
  assert.equal(failWarnJson.code, 1);
  const failWarnPayload = JSON.parse(failWarnJson.stdout);
  assert.equal(failWarnPayload.valid, false);
  assert.equal(failWarnPayload.summary.failed, 0);
  assert.equal(failWarnPayload.summary.warnings, 1);
});

test('emits structured JSON error envelopes for operational, parse, and argument errors (F083-F086)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-json-err-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const missingEnv = execInProcess(['check', '--env', 'nope.env', '--schema', 'nope.schema', '--json'], dir);
  assert.equal(missingEnv.code, 1);
  assert.equal(JSON.parse(missingEnv.stdout).error.code, 'ENV_FILE_NOT_FOUND');

  const envPath = path.join(dir, '.env');
  fs.writeFileSync(envPath, 'PORT=3000\n', 'utf8');
  const missingSchema = execInProcess(['check', '--env', envPath, '--schema', 'nope.schema', '--json'], dir);
  assert.equal(missingSchema.code, 1);
  assert.equal(JSON.parse(missingSchema.stdout).error.code, 'SCHEMA_FILE_NOT_FOUND');

  const badEnvPath = path.join(dir, '.env.bad');
  const validSchemaPath = path.join(dir, '.env.schema');
  fs.writeFileSync(badEnvPath, 'NOT_AN_ASSIGNMENT\n', 'utf8');
  fs.writeFileSync(validSchemaPath, 'PORT:port:required:Port\n', 'utf8');
  const parseEnvErr = execInProcess(['check', '--env', badEnvPath, '--schema', validSchemaPath, '--json'], dir);
  assert.equal(parseEnvErr.code, 1);
  assert.equal(JSON.parse(parseEnvErr.stdout).error.code, 'ENV_PARSE_ERROR');
  assert.equal(JSON.parse(parseEnvErr.stdout).error.line, 1);

  const wrongFlag = execInProcess(['check', '--preset', 'nextjs', '--json'], dir);
  assert.equal(wrongFlag.code, 1);
  assert.equal(JSON.parse(wrongFlag.stdout).error.code, 'INVALID_ARGUMENTS');

  const unknownOptJson = execInProcess(['check', '--does-not-exist', '--json'], dir);
  assert.equal(unknownOptJson.code, 1);
  assert.equal(JSON.parse(unknownOptJson.stdout).error.code, 'INVALID_ARGUMENTS');

  const conflictFormat = execInProcess(['check', '--json', '--format', 'compact'], dir);
  assert.equal(conflictFormat.code, 1);
  assert.equal(JSON.parse(conflictFormat.stdout).error.code, 'INVALID_ARGUMENTS');

  const badFormat = execInProcess(['check', '--format', 'xml'], dir);
  assert.equal(badFormat.code, 1);
  assert.match(badFormat.stderr, /Invalid --format/);

  const extraPositional = execInProcess(['check', '.env.production', '--json'], dir);
  assert.equal(extraPositional.code, 1);
  assert.match(JSON.parse(extraPositional.stdout).error.message, /Unexpected positional argument/);

  const emptyPath = execInProcess(['check', '--env', '', '--json'], dir);
  assert.equal(emptyPath.code, 1);
  assert.match(JSON.parse(emptyPath.stdout).error.message, /cannot be empty/);

  const unknownCmd = execInProcess(['chekc'], dir);
  assert.equal(unknownCmd.code, 1);
  assert.match(unknownCmd.stderr, /Did you mean "check"\?/);

  const badPreset = execInProcess(['init', '--preset', 'nextj', '--schema', path.join(dir, 'a.schema')], dir);
  assert.equal(badPreset.code, 1);
  assert.match(badPreset.stderr, /Did you mean "nextjs"\?/);

  assert.equal(closestMatch('zzzzzzzzzz', ['check', 'init']), null);
});

test('init creates atomically, rejects dangling symlinks, supports --force, --json, and --from --optional (BUG-10)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-init-atomic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const schemaPath = path.join(dir, '.env.schema');
  const first = execInProcess(['init', '--schema', schemaPath, '--json'], dir);
  assert.equal(first.code, 0);
  assert.equal(JSON.parse(first.stdout).created, true);
  const originalContent = fs.readFileSync(schemaPath, 'utf8');

  const duplicate = execInProcess(['init', '--schema', schemaPath, '--json'], dir);
  assert.equal(duplicate.code, 1);
  assert.equal(JSON.parse(duplicate.stdout).error.code, 'SCHEMA_ALREADY_EXISTS');
  assert.equal(fs.readFileSync(schemaPath, 'utf8'), originalContent);

  // Dangling symlink must fail with SCHEMA_ALREADY_EXISTS and leave target absent
  if (process.platform !== 'win32') {
    const danglingTarget = path.join(dir, 'never-created.schema');
    const danglingLink = path.join(dir, 'dangling.schema');
    fs.symlinkSync(danglingTarget, danglingLink);
    const symlinkRes = execInProcess(['init', '--schema', danglingLink, '--json'], dir);
    assert.equal(symlinkRes.code, 1);
    assert.equal(JSON.parse(symlinkRes.stdout).error.code, 'SCHEMA_ALREADY_EXISTS');
    assert.equal(fs.existsSync(danglingTarget), false);
  }

  const forced = execInProcess(['init', '--preset', 'redis', '--schema', schemaPath, '--force', '--json'], dir);
  assert.equal(forced.code, 0);
  assert.equal(JSON.parse(forced.stdout).preset, 'redis');
  assert.match(fs.readFileSync(schemaPath, 'utf8'), /REDIS_URL/);

  // Test --from --optional end-to-end
  const srcEnv = path.join(dir, 'source.env');
  const optSchema = path.join(dir, 'optional.schema');
  fs.writeFileSync(srcEnv, 'PORT=3000\nBLANK=\n', 'utf8');
  const optRes = execInProcess(['init', '--from', srcEnv, '--optional', '--schema', optSchema, '--json'], dir);
  assert.equal(optRes.code, 0);
  assert.equal(JSON.parse(optRes.stdout).from, srcEnv);
  const optContent = fs.readFileSync(optSchema, 'utf8');
  assert.match(optContent, /PORT:port:optional:Inferred from env file/);
  assert.match(optContent, /BLANK:string:optional:Inferred from env file::allow-empty/);

  const badOptional = execInProcess(['init', '--optional', '--schema', path.join(dir, 'x.schema'), '--json'], dir);
  assert.equal(badOptional.code, 1);
  assert.equal(JSON.parse(badOptional.stdout).error.code, 'INVALID_ARGUMENTS');

  const bothFlags = execInProcess(['init', '--preset', 'redis', '--from', srcEnv, '--json'], dir);
  assert.equal(bothFlags.code, 1);
  assert.equal(JSON.parse(bothFlags.stdout).error.code, 'INVALID_ARGUMENTS');

  const missingFrom = execInProcess(['init', '--from', path.join(dir, 'missing.env'), '--schema', path.join(dir, 'y.schema'), '--json'], dir);
  assert.equal(missingFrom.code, 1);
  assert.equal(JSON.parse(missingFrom.stdout).error.code, 'ENV_FILE_NOT_FOUND');
});

test('action.yml executes safely across pass, validation failure, warning-policy failure, and invalid inputs (BUG-01, F092, F093)', (t) => {
  const actionPath = path.join(__dirname, '..', 'action.yml');
  const actionYaml = fs.readFileSync(actionPath, 'utf8').replace(/\r\n/g, '\n');

  // Verify env mappings exist and no direct ${{ inputs.* }} interpolation appears inside the Bash run script
  for (const key of ['INPUT_ENV', 'INPUT_SCHEMA', 'INPUT_STRICT', 'INPUT_JSON', 'INPUT_SECRETS', 'INPUT_FORMAT', 'INPUT_FAIL_ON_WARNINGS']) {
    assert.match(actionYaml, new RegExp(`${key}:\\s*\\$\\{\\{\\s*inputs\\.`));
  }
  const runBlockMatch = actionYaml.match(/run:\s*\|\n([\s\S]+)$/);
  assert.ok(runBlockMatch, 'Expected composite action run block');
  assert.equal(actionYaml.includes('npm ci'), false, 'Zero-dependency action must not run npm ci');
  const bashScript = runBlockMatch[1].replace(/^ {8}/gm, '');
  assert.equal(/\$\{\{\s*inputs\./.test(bashScript), false, 'Bash script must not directly interpolate inputs');

  const bashCmd = process.platform === 'win32'
    ? (['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'].find((p) => fs.existsSync(p)) || 'bash')
    : 'bash';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-action-exec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const markerFile = path.join(dir, 'pwned.txt');
  const envFile = path.join(dir, '$(touch pwned.txt).env');
  const schemaFile = path.join(dir, 'my schema.env.schema');
  const ghOutput = path.join(dir, 'github_output.txt');
  fs.writeFileSync(envFile, 'PORT=3000\nOLD_KEY=val\n', 'utf8');
  fs.writeFileSync(schemaFile, 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove\n', 'utf8');

  const runAction = (overrides) => {
    fs.writeFileSync(ghOutput, '', 'utf8');
    const result = spawnSync(bashCmd, ['-euo', 'pipefail', '-c', bashScript], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: path.join(__dirname, '..'),
        GITHUB_OUTPUT: ghOutput,
        INPUT_ENV: envFile,
        INPUT_SCHEMA: schemaFile,
        INPUT_STRICT: 'true',
        INPUT_JSON: 'false',
        INPUT_SECRETS: 'true',
        INPUT_FORMAT: 'compact',
        INPUT_FAIL_ON_WARNINGS: 'false',
        ...overrides
      }
    });
    return { result, outputs: fs.readFileSync(ghOutput, 'utf8') };
  };

  // 1. Passing run with shell metacharacters in filename
  const ok = runAction({});
  assert.equal(ok.result.status, 0, ok.result.stderr);
  assert.equal(fs.existsSync(markerFile), false, 'Shell metacharacters in filename must not execute');
  assert.match(ok.outputs, /valid=true/);
  assert.match(ok.outputs, /failed-count=0/);

  // 2. Warning-policy failure with JSON mode
  const warnFail = runAction({ INPUT_JSON: 'true', INPUT_FAIL_ON_WARNINGS: 'true' });
  assert.equal(warnFail.result.status, 1);
  assert.equal(JSON.parse(warnFail.result.stdout).valid, false);
  assert.match(warnFail.outputs, /valid=false/);
  assert.match(warnFail.outputs, /failed-count=0/);

  // 3. Validation failure with invalid port
  const badEnvFile = path.join(dir, 'bad.env');
  fs.writeFileSync(badEnvFile, 'PORT=banana\n', 'utf8');
  const valFail = runAction({ INPUT_ENV: badEnvFile, INPUT_FORMAT: 'table' });
  assert.equal(valFail.result.status, 1);
  assert.match(valFail.outputs, /valid=false/);
  assert.match(valFail.outputs, /failed-count=1/);

  // 4. Invalid boolean & invalid format inputs
  const badBool = runAction({ INPUT_STRICT: 'yes' });
  assert.equal(badBool.result.status, 1);
  assert.match(badBool.result.stdout, /must be exactly 'true' or 'false'/);

  const badFmt = runAction({ INPUT_FORMAT: 'xml' });
  assert.equal(badFmt.result.status, 1);
  assert.match(badFmt.result.stdout, /Input format must be one of/);
});
