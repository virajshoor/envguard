const fs = require('node:fs');

// Poll paths, not open file descriptors, so atomic editor saves and missing
// files are handled identically on every platform.
function watchChecks(files, check) {
  const watched = new Set();
  let timer;
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 60);
  }
  function refresh() {
    const next = new Set(files);
    const status = check(file => next.add(file));
    for (const file of watched) {
      if (!next.has(file)) {
        fs.unwatchFile(file, changed);
        watched.delete(file);
      }
    }
    for (const file of next) {
      if (!watched.has(file)) {
        fs.watchFile(file, { interval: 250 }, changed);
        watched.add(file);
      }
    }
    return status;
  }
  return refresh();
}

module.exports = { watchChecks };
