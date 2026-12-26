const fs = require('node:fs');

function fingerprint(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch (error) {
    // A missing or temporarily unreadable file can become available later.
    return error.code;
  }
}

function watchChecks(files, check) {
  const watched = new Map();
  function track(file) {
    watched.set(file, fingerprint(file));
  }

  // Snapshot each input before parsing it. A save immediately after reporting
  // the result must be visible on the next poll, even for a new include.
  function refresh() {
    watched.clear();
    files.forEach(track);
    return check(track);
  }

  const initial = refresh();
  setInterval(() => {
    for (const [file, previous] of watched) {
      if (fingerprint(file) !== previous) {
        refresh();
        break;
      }
    }
  }, 250);
  return initial;
}

module.exports = { watchChecks };
