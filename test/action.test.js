const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runCli } = require('../lib/cli');

const SGR_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const projectRoot = path.join(__dirname, '..');

function stripSgr(text) {
  return text.replace(SGR_PATTERN, '');
}

function findBash() {
  if (process.platform === 'win32') {
    for (const candidate of ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe']) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return 'bash';
}

function loadActionScript() {
  const actionYaml = fs.readFileSync(path.join(projectRoot, 'action.yml'), 'utf8').replace(/\r\n/g, '\n');
  const runBlockMatch = actionYaml.match(/run:\s*\|\n([\s\S]+)$/);
  assert.ok(runBlockMatch, 'Expected the composite action run block');
  return actionYaml;
}

function createActionHarness(t) {
  const actionYaml = loadActionScript();
  const bashScript = actionYaml.match(/run:\s*\|\n([\s\S]+)$/)[1].replace(/^ {8}/gm, '');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-action-single-pass-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (name, content) => {
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
  };
  const schemaFile = write('app.schema', 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove me\n');
  const githubOutput = path.join(dir, 'github_output.txt');

  const run = (overrides = {}) => {
    fs.writeFileSync(githubOutput, '', 'utf8');
    const result = spawnSync(findBash(), ['-euo', 'pipefail', '-c', bashScript], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: projectRoot,
        GITHUB_OUTPUT: githubOutput,
        INPUT_ENV: write('ok.env', 'PORT=3000\nOLD_KEY=legacy\n'),
        INPUT_SCHEMA: schemaFile,
        INPUT_STRICT: 'false',
        INPUT_JSON: 'false',
        INPUT_SECRETS: 'false',
        INPUT_FORMAT: '',
        INPUT_FAIL_ON_WARNINGS: 'false',
        ...overrides
      }
    });
    if (result.error) {
      throw result.error;
    }
    // Debug diagnostics go straight to stderr and are irrelevant to the action contract.
    const stderr = result.stderr.replace(/\r\n/g, '\n').split('\n').filter((line) => !line.startsWith('[envguard:debug]')).join('\n');
    return {
      status: result.status,
      stdout: stripSgr(result.stdout.replace(/\r\n/g, '\n')),
      stderr,
      outputs: fs.readFileSync(githubOutput, 'utf8').replace(/\r\n/g, '\n')
    };
  };

  return {
    dir,
    write,
    schemaFile,
    githubOutput,
    okEnv: path.join(dir, 'ok.env'),
    warnEnv: write('warn.env', 'PORT=3000\nOLD_KEY=legacy\n'),
    badEnv: write('bad.env', 'PORT=banana\n'),
    extraEnv: write('extra.env', 'PORT=3000\nOLD_KEY=legacy\nEXTRA_KEY=1\n'),
    secretEnv: write('secret.env', 'PORT=3000\nAPI_KEY=abc123\n'),
    cleanEnv: write('clean.env', 'PORT=3000\n'),
    missingEnv: path.join(dir, 'missing.env'),
    missingSchema: path.join(dir, 'missing.schema'),
    run
  };
}

const EXPECTED_OUTPUTS = (valid, failed) => `valid=${valid}\nfailed-count=${failed}\n`;

test('action.yml declares a single-pass, zero-install composite step with no direct input interpolation', () => {
  const actionYaml = loadActionScript();
  const bashScript = actionYaml.match(/run:\s*\|\n([\s\S]+)$/)[1].replace(/^ {8}/gm, '');

  for (const key of ['INPUT_ENV', 'INPUT_SCHEMA', 'INPUT_PROCESS_ENV', 'INPUT_STRICT', 'INPUT_JSON', 'INPUT_SECRETS', 'INPUT_FORMAT', 'INPUT_FAIL_ON_WARNINGS']) {
    assert.match(actionYaml, new RegExp(`${key}:\\s*\\$\\{\\{\\s*inputs\\.`));
  }
  assert.equal(actionYaml.includes('npm ci'), false, 'Zero-dependency action must not run npm ci');
  assert.equal(actionYaml.includes('npm install'), false, 'Zero-dependency action must not install packages');
  assert.equal(actionYaml.includes('npx '), false, 'Zero-dependency action must not download packages');

  // The node program is started exactly once and fed through a quoted heredoc, so bash never
  // expands anything inside the JavaScript and env values reach it only as arguments.
  assert.equal((bashScript.match(/^[ \t]*node - /gm) || []).length, 1);
  assert.match(bashScript, /<<'NODE'\n/);
  assert.equal(/\$\{\{\s*inputs\./.test(bashScript), false, 'Bash script must not directly interpolate inputs');
  assert.match(bashScript, /require\(path\.join\(actionPath, 'lib', 'cli'\)\)/);
});

test('action runs the check once and emits table, compact, github, and json output from the same result', (t) => {
  const action = createActionHarness(t);

  // 1. Default (empty) format and an explicit table format render identically.
  const implicitTable = action.run();
  assert.equal(implicitTable.status, 0, implicitTable.stderr);
  assert.equal(implicitTable.stderr, '');
  assert.match(implicitTable.stdout, /^PASS\s+\| PORT\s+\| port\s+\| yes\s+\| OK\s*$/m);
  assert.match(implicitTable.stdout, /^WARN\s+\| OLD_KEY\s+\| string\s+\| no\s+\| Remove me\s*$/m);
  assert.equal(implicitTable.outputs, EXPECTED_OUTPUTS(true, 0));
  const explicitTable = action.run({ INPUT_FORMAT: 'table' });
  assert.equal(explicitTable.status, 0);
  assert.equal(explicitTable.stdout, implicitTable.stdout);
  assert.equal(explicitTable.outputs, implicitTable.outputs);

  // 2. compact: one line per check followed by the human summary.
  const compact = action.run({ INPUT_FORMAT: 'compact' });
  assert.equal(compact.status, 0, compact.stderr);
  assert.equal(compact.stderr, '');
  assert.match(compact.stdout, /^PASS PORT \(port\): OK\nWARN OLD_KEY \(string\): Remove me\n/);
  assert.match(compact.stdout, /1\/2 checks passed with 1 warning\. Environment is valid\./);
  assert.equal(compact.outputs, EXPECTED_OUTPUTS(true, 0));

  // 3. github: workflow commands for warnings and failures plus the human summary.
  const github = action.run({ INPUT_FORMAT: 'github' });
  assert.equal(github.status, 0, github.stderr);
  assert.equal(github.stderr, '');
  assert.match(github.stdout, /^::warning::OLD_KEY \(string\) \[DEPRECATED\]: Remove me\n/);
  assert.equal(github.stdout.includes('::error::'), false);
  assert.equal(github.stdout.includes('::warning::PORT'), false);
  assert.equal(github.outputs, EXPECTED_OUTPUTS(true, 0));

  // 4. json: raw CLI JSON on stdout, reachable through the json input, the format input,
  //    or both at once (the json input takes precedence for backward compatibility).
  const direct = [];
  runCli(['check', '--env', action.okEnv, '--schema', action.schemaFile, '--json'], {
    stdout: direct,
    stderr: [],
    cwd: action.dir,
    env: process.env
  });
  const directJson = direct.join('');
  assert.equal(typeof JSON.parse(directJson), 'object');
  for (const overrides of [{ INPUT_JSON: 'true' }, { INPUT_FORMAT: 'json' }, { INPUT_JSON: 'true', INPUT_FORMAT: 'compact' }]) {
    const json = action.run(overrides);
    assert.equal(json.status, 0, `${JSON.stringify(overrides)}: ${json.stderr}`);
    assert.equal(json.stderr, '');
    assert.equal(json.stdout, directJson, JSON.stringify(overrides));
    assert.equal(json.outputs, EXPECTED_OUTPUTS(true, 0));
  }
});

test('action reports validation failures, warning-policy failures, and secret warnings consistently', (t) => {
  const action = createActionHarness(t);

  // Validation failure: every format reports the same failed count and non-zero exit.
  for (const [overrides, expected] of [
    [{ INPUT_ENV: action.badEnv }, /^FAIL\s+\| PORT\s+\| port\s+\| yes\s+\| Expected a port between 1 and 65535\s*$/m],
    [{ INPUT_ENV: action.badEnv, INPUT_FORMAT: 'compact' }, /^FAIL PORT \(port\): Expected a port between 1 and 65535\n/],
    [{ INPUT_ENV: action.badEnv, INPUT_FORMAT: 'github' }, /^::error::PORT \(port\) \[INVALID_TYPE\]: Expected a port between 1 and 65535\n/]
  ]) {
    const result = action.run(overrides);
    assert.equal(result.status, 1, JSON.stringify(overrides));
    assert.match(result.stdout, expected, JSON.stringify(overrides));
    assert.match(result.stdout, /1\/2 checks failed\. Fix your env file before deploying\./);
    assert.equal(result.stderr, '');
    assert.equal(result.outputs, EXPECTED_OUTPUTS(false, 1), JSON.stringify(overrides));
  }
  const failureJson = action.run({ INPUT_ENV: action.badEnv, INPUT_JSON: 'true' });
  assert.equal(failureJson.status, 1);
  assert.equal(failureJson.outputs, EXPECTED_OUTPUTS(false, 1));
  assert.deepEqual(JSON.parse(failureJson.stdout).summary, { passed: 1, warnings: 0, failed: 1, total: 2 });

  // Warning-policy failure: nothing failed, but --fail-on-warnings makes the run invalid.
  for (const format of ['', 'table', 'compact', 'github']) {
    const result = action.run({ INPUT_FAIL_ON_WARNINGS: 'true', INPUT_FORMAT: format });
    assert.equal(result.status, 1, `format=${format}`);
    assert.match(result.stdout, /Failing due to --fail-on-warnings\./, `format=${format}`);
    assert.equal(result.stderr, '', `format=${format}`);
    assert.equal(result.outputs, EXPECTED_OUTPUTS(false, 0), `format=${format}`);
  }
  const warnJson = action.run({ INPUT_FAIL_ON_WARNINGS: 'true', INPUT_JSON: 'true' });
  assert.equal(warnJson.status, 1);
  assert.equal(warnJson.outputs, EXPECTED_OUTPUTS(false, 0));
  assert.deepEqual(JSON.parse(warnJson.stdout).summary, { passed: 1, warnings: 1, failed: 0, total: 2 });

  // Without the policy the very same warnings are non-fatal.
  const tolerated = action.run({ INPUT_ENV: action.warnEnv });
  assert.equal(tolerated.status, 0);
  assert.equal(tolerated.outputs, EXPECTED_OUTPUTS(true, 0));

  // A clean env satisfies the policy.
  const clean = action.run({ INPUT_ENV: action.cleanEnv, INPUT_FAIL_ON_WARNINGS: 'true' });
  assert.equal(clean.status, 0);
  assert.equal(clean.outputs, EXPECTED_OUTPUTS(true, 0));

  // Secret hygiene warnings follow the same policy without ever counting as failures.
  const secrets = action.run({ INPUT_ENV: action.secretEnv, INPUT_SECRETS: 'true' });
  assert.equal(secrets.status, 0);
  assert.match(secrets.stdout, /^WARN\s+\| API_KEY\s+\| secret-safety\s+\| no\s+\| Sensitive value looks unusually short\s*$/m);
  assert.deepEqual(JSON.parse(action.run({ INPUT_ENV: action.secretEnv, INPUT_SECRETS: 'true', INPUT_JSON: 'true' }).stdout).results.map((r) => r.code), ['OK', 'OPTIONAL_NOT_SET', 'SECRET_SHORT']);
  assert.equal(secrets.outputs, EXPECTED_OUTPUTS(true, 0));
  const secretsStrict = action.run({ INPUT_ENV: action.secretEnv, INPUT_SECRETS: 'true', INPUT_FAIL_ON_WARNINGS: 'true' });
  assert.equal(secretsStrict.status, 1);
  assert.equal(secretsStrict.outputs, EXPECTED_OUTPUTS(false, 0));

  // --strict surfaces unknown keys as failures.
  const extra = action.run({ INPUT_ENV: action.extraEnv, INPUT_STRICT: 'true' });
  assert.equal(extra.status, 1);
  assert.match(extra.stdout, /^FAIL\s+\| EXTRA_KEY\s+\| unknown\s+\| no\s+\| Unknown key not in schema\s*$/m);
  assert.equal(extra.outputs, EXPECTED_OUTPUTS(false, 1));
  const extraAllowed = action.run({ INPUT_ENV: action.extraEnv });
  assert.equal(extraAllowed.status, 0);
  assert.equal(extraAllowed.outputs, EXPECTED_OUTPUTS(true, 0));
});

test('action turns missing files into operational errors and still publishes outputs', (t) => {
  const action = createActionHarness(t);

  const missingEnv = action.run({ INPUT_ENV: action.missingEnv });
  assert.equal(missingEnv.status, 1);
  assert.equal(missingEnv.stdout, '');
  assert.equal(missingEnv.stderr, `Env file not found: ${action.missingEnv}\n`);
  assert.equal(missingEnv.outputs, EXPECTED_OUTPUTS(false, 0));

  const missingSchema = action.run({ INPUT_SCHEMA: action.missingSchema });
  assert.equal(missingSchema.status, 1);
  assert.equal(missingSchema.stdout, '');
  assert.equal(missingSchema.stderr, `Schema file not found: ${action.missingSchema}\n`);
  assert.equal(missingSchema.outputs, EXPECTED_OUTPUTS(false, 0));

  // Non-JSON formats keep stdout clean; the json format forwards the CLI error envelope instead.
  for (const format of ['table', 'compact', 'github']) {
    const result = action.run({ INPUT_ENV: action.missingEnv, INPUT_FORMAT: format });
    assert.equal(result.status, 1, format);
    assert.equal(result.stdout, '', format);
    assert.equal(result.stderr, `Env file not found: ${action.missingEnv}\n`, format);
    assert.equal(result.outputs, EXPECTED_OUTPUTS(false, 0), format);
  }
  const json = action.run({ INPUT_ENV: action.missingEnv, INPUT_FORMAT: 'json' });
  assert.equal(json.status, 1);
  assert.equal(json.stderr, '');
  assert.deepEqual(JSON.parse(json.stdout).error, { code: 'ENV_FILE_NOT_FOUND', message: `Env file not found: ${action.missingEnv}` });
  assert.equal(json.outputs, EXPECTED_OUTPUTS(false, 0));
});

test('action rejects invalid boolean and format inputs before running envguard', (t) => {
  const action = createActionHarness(t);

  for (const [overrides, expected] of [
    [{ INPUT_STRICT: 'yes' }, "Input strict must be exactly 'true' or 'false', got 'yes'."],
    [{ INPUT_STRICT: 'TRUE' }, "Input strict must be exactly 'true' or 'false', got 'TRUE'."],
    [{ INPUT_JSON: '1' }, "Input json must be exactly 'true' or 'false', got '1'."],
    [{ INPUT_SECRETS: 'False' }, "Input secrets must be exactly 'true' or 'false', got 'False'."],
    [{ INPUT_FAIL_ON_WARNINGS: 'on' }, "Input fail-on-warnings must be exactly 'true' or 'false', got 'on'."],
    [{ INPUT_FORMAT: 'xml' }, "Input format must be one of table, json, compact, github, or sarif, got 'xml'."],
    [{ INPUT_FORMAT: 'JSON' }, "Input format must be one of table, json, compact, github, or sarif, got 'JSON'."],
    [{ INPUT_FORMAT: ' ' }, "Input format must be one of table, json, compact, github, or sarif, got ' '."],
    // An invalid boolean is rejected even when the json input would take precedence.
    [{ INPUT_JSON: 'true', INPUT_STRICT: 'maybe' }, "Input strict must be exactly 'true' or 'false', got 'maybe'."]
  ]) {
    const result = action.run(overrides);
    assert.equal(result.status, 1, JSON.stringify(overrides));
    assert.equal(result.stdout, `::error::${expected}\n`, JSON.stringify(overrides));
    assert.equal(result.stderr, '', JSON.stringify(overrides));
    // Invalid input never reaches envguard, so no outputs are published.
    assert.equal(result.outputs, '', JSON.stringify(overrides));
  }

  // Documented precedence: the json input wins, so the format input is not consulted at all.
  const jsonWins = action.run({ INPUT_JSON: 'true', INPUT_FORMAT: 'xml' });
  assert.equal(jsonWins.status, 0, jsonWins.stderr);
  assert.equal(JSON.parse(jsonWins.stdout).valid, true);
  assert.equal(jsonWins.outputs, EXPECTED_OUTPUTS(true, 0));
});

test('action passes env and schema paths with shell metacharacters to envguard as literal arguments', (t) => {
  const action = createActionHarness(t);
  const markerFile = path.join(action.dir, 'pwned.txt');
  const envFile = action.write('$(touch pwned.txt).env', 'PORT=3000\nOLD_KEY=legacy\n');
  const schemaFile = action.write('my schema.env.schema', 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove me\n');

  for (const overrides of [{}, { INPUT_FORMAT: 'json' }]) {
    const result = action.run({ INPUT_ENV: envFile, INPUT_SCHEMA: schemaFile, ...overrides });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.outputs, EXPECTED_OUTPUTS(true, 0));
  }
  assert.equal(fs.existsSync(markerFile), false, 'Shell metacharacters in a file name must not execute');

  // The same paths in an error message are reported verbatim.
  const missing = path.join(action.dir, 'no such $(rm -rf pwned.txt).env');
  const failure = action.run({ INPUT_ENV: missing, INPUT_SCHEMA: schemaFile });
  assert.equal(failure.status, 1);
  assert.equal(failure.stderr, `Env file not found: ${missing}\n`);
  assert.equal(fs.existsSync(markerFile), false);
});

test('action supports process-env alone and emits SARIF with process.env as the artifact', (t) => {
  const action = createActionHarness(t);
  const sarif = action.run({
    INPUT_ENV: '',
    INPUT_PROCESS_ENV: 'true',
    INPUT_FORMAT: 'sarif',
    PORT: '3000'
  });

  assert.equal(sarif.status, 0, sarif.stderr);
  assert.equal(sarif.stderr, '');
  assert.equal(sarif.outputs, EXPECTED_OUTPUTS(true, 0));
  const document = JSON.parse(sarif.stdout);
  assert.equal(document.version, '2.1.0');
  assert.equal(document.runs[0].tool.driver.name, 'envguard');
  assert.equal(document.runs[0].results.length, 0, 'passing non-warning results are omitted from SARIF');

  const failing = action.run({
    INPUT_ENV: '',
    INPUT_PROCESS_ENV: 'true',
    INPUT_FORMAT: 'sarif',
    PORT: 'not-a-port'
  });
  assert.equal(failing.status, 1);
  assert.equal(failing.outputs, EXPECTED_OUTPUTS(false, 1));
  const failingDocument = JSON.parse(failing.stdout);
  assert.equal(failingDocument.runs[0].results.length, 1);
  assert.equal(failingDocument.runs[0].results[0].level, 'error');
  assert.equal(failingDocument.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'process.env');
});

test('action layers newline-separated env files in order and trims whitespace-only lines', (t) => {
  const action = createActionHarness(t);
  const base = action.write('layer-base.env', 'PORT=3000\nOLD_KEY=legacy\n');
  const override = action.write('layer-override.env', 'PORT=4000\n');
  const schema = action.write('layered.schema', 'PORT:enum(4000):required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove me\n');

  const layered = action.run({
    INPUT_ENV: `\n  ${base}\n\t${override}\n   \n`,
    INPUT_SCHEMA: schema,
    INPUT_FORMAT: 'json'
  });
  assert.equal(layered.status, 0, layered.stderr);
  assert.equal(JSON.parse(layered.stdout).valid, true);
  assert.equal(layered.outputs, EXPECTED_OUTPUTS(true, 0));

  const reversed = action.run({
    INPUT_ENV: `${override}\n${base}`,
    INPUT_SCHEMA: schema,
    INPUT_FORMAT: 'json'
  });
  assert.equal(reversed.status, 1);
  assert.equal(JSON.parse(reversed.stdout).valid, false);
  assert.equal(reversed.outputs, EXPECTED_OUTPUTS(false, 1));
});

test('action process environment overrides values from env files', (t) => {
  const action = createActionHarness(t);
  const file = action.write('mode.env', 'MODE=file\nPORT=3000\n');
  const schema = action.write('process-precedence.schema', 'MODE:enum(process):required:Mode\nPORT:port:required:Port\n');

  const result = action.run({
    INPUT_ENV: file,
    INPUT_SCHEMA: schema,
    INPUT_PROCESS_ENV: 'true',
    INPUT_FORMAT: 'json',
    MODE: 'process',
    PORT: '9000'
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).valid, true);
  assert.equal(result.outputs, EXPECTED_OUTPUTS(true, 0));

  const fileOnly = action.run({
    INPUT_ENV: file,
    INPUT_SCHEMA: schema,
    INPUT_PROCESS_ENV: 'false',
    INPUT_FORMAT: 'json',
    MODE: 'process',
    PORT: '9000'
  });
  assert.equal(fileOnly.status, 1);
  assert.equal(JSON.parse(fileOnly.stdout).valid, false);
});

test('action SARIF uses the last newline-separated env file as its primary artifact', (t) => {
  const action = createActionHarness(t);
  const first = action.write('sarif first.env', 'PORT=bad\n');
  const last = action.write('sarif last#file.env', 'PORT=bad\n');

  const result = action.run({
    INPUT_ENV: `${first}\n${last}`,
    INPUT_FORMAT: 'sarif'
  });
  assert.equal(result.status, 1);
  const document = JSON.parse(result.stdout);
  const artifact = document.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri;
  const expected = encodeURI(last.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  assert.equal(artifact, expected);
  assert.equal(result.outputs, EXPECTED_OUTPUTS(false, 1));
});

test('action escapes newlines, carriage returns, and percent signs in invalid boolean and format input errors', (t) => {
  const action = createActionHarness(t);

  const badBoolean = 'yes\n::error::injected%\rnext';
  const booleanResult = action.run({ INPUT_STRICT: badBoolean });
  assert.equal(booleanResult.status, 1);
  assert.equal(
    booleanResult.stdout,
    "::error::Input strict must be exactly 'true' or 'false', got 'yes%0A::error::injected%25%0Dnext'.\n"
  );
  assert.equal(booleanResult.stdout.split('\n').length, 2, 'workflow command injection must remain one physical line');
  assert.equal(booleanResult.stdout.includes('::error::injected%\n'), false);
  assert.equal(booleanResult.outputs, '');

  const badFormat = 'xml\n::warning::format-injected%\rnext';
  const formatResult = action.run({ INPUT_FORMAT: badFormat });
  assert.equal(formatResult.status, 1);
  assert.equal(
    formatResult.stdout,
    "::error::Input format must be one of table, json, compact, github, or sarif, got 'xml%0A::warning::format-injected%25%0Dnext'.\n"
  );
  assert.equal(formatResult.stdout.split('\n').length, 2);
  assert.equal(formatResult.outputs, '');

  const badProcessEnv = action.run({ INPUT_PROCESS_ENV: 'yes\n::error::process-injected' });
  assert.equal(badProcessEnv.status, 1);
  assert.equal(
    badProcessEnv.stdout,
    "::error::Input process-env must be exactly 'true' or 'false', got 'yes%0A::error::process-injected'.\n"
  );
});
