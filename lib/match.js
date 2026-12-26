function levenshteinDistance(left, right) {
  let a = String(left);
  let b = String(right);
  if (a === b) {
    return 0;
  }
  if (a.length < b.length) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  if (b.length === 0) {
    return a.length;
  }

  const previous = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) {
    previous[j] = j;
  }

  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    const leftCode = a.charCodeAt(i - 1);

    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      const substitution = leftCode === b.charCodeAt(j - 1) ? 0 : 1;
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + substitution
      );
      diagonal = above;
    }
  }

  return previous[b.length];
}

function closestMatch(value, candidates) {
  const raw = String(value);
  const needle = raw.toLowerCase();
  const maxDistance = Math.max(2, Math.floor(raw.length / 3));
  let best = null;
  let bestDistance = Infinity;

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const distance = levenshteinDistance(needle, String(candidate).toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }

  return bestDistance <= maxDistance ? best : null;
}

function keyDistance(left, right) {
  // A single adjacent swap is a common typo even in short names like PORT.
  if (left.length === right.length) {
    for (let i = 0; i < left.length - 1; i++) {
      if (left[i] === right[i]) continue;
      if (left[i] === right[i + 1] && left[i + 1] === right[i] &&
          left.slice(i + 2) === right.slice(i + 2)) return 1;
      break;
    }
  }
  return levenshteinDistance(left, right);
}

// Bound work for large process environments and avoid guessing between ties.
function suggestKey(key, candidates) {
  if (key.length < 3 || key.length > 80 || candidates.length > 500) return null;
  const limit = key.length < 5 ? 1 : 2;
  let best = Infinity;
  let match = null;
  for (const candidate of candidates) {
    if (Math.abs(candidate.length - key.length) > limit) continue;
    const distance = keyDistance(key.toUpperCase(), candidate.toUpperCase());
    if (distance > limit || distance > best) continue;
    match = distance === best ? null : candidate;
    best = distance;
  }
  return match;
}

module.exports = { closestMatch, levenshteinDistance, suggestKey };
