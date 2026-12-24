const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCli } = require('../lib/cli');

function makeTempDir(t, prefix = 'envguard-v16-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(dir, name, content) {
  const filePath = path.join(dir, name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function runCliInProcess(argv, cwd, env = {}) {
  const stdout = [];
  const stderr = [];
  const code = runCli(argv, { stdout, stderr, cwd, env });
  return {
    code,
    stdout: stdout.join('').replace(/\r\n/g, '\n'),
    stderr: stderr.join('').replace(/\r\n/g, '\n')
  };
}

function assertNotContainsSecret(haystack, secret, message) {
  if (secret && haystack.includes(secret)) {
    throw new Error(message || 'Secret leaked in output');
  }
}

module.exports = {
  makeTempDir,
  writeFile,
  runCliInProcess,
  assertNotContainsSecret
};
