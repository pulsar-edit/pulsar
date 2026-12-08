// Shared by the main process and the renderer. Keep this module pure and
// stateless; the main process's per-window key bookkeeping lives in
// `main-process/state-keys.js` and must not be loaded in the renderer.

const crypto = require('crypto');

// Compute the state key that a window with the given project roots would use
// if it were the only window with those roots. Sorting means the key doesn't
// depend on the order in which the roots were added. Returns `null` for an
// empty set of paths, since a window with no project roots has no state key.
function getIdealStateKey(projectPaths) {
  if (!Array.isArray(projectPaths) || projectPaths.length === 0) {
    return null;
  }
  let normalizedPathString = projectPaths.slice().sort().join('\n');
  let hash = crypto.createHash('sha1').update(normalizedPathString).digest('hex');
  return `editor-${hash}`;
}

module.exports = { getIdealStateKey };
