#!/usr/bin/env node

const { runCli } = require('../lib/cli');

Promise.resolve(runCli(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  cwd: process.cwd(),
  env: process.env
})).then(code => { process.exitCode = code; });
