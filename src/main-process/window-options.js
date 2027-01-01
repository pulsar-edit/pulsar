// Pure helpers for persisting and restoring window options.
//
// A window's `projectRoots` can temporarily contain roots that were added
// to an existing window but that its renderer has not adopted yet (for
// example while the restore-state dialog is showing, or before the user
// chooses to recover the saved state in a new window). Only the last
// renderer-confirmed roots may be persisted; otherwise saving on blur
// records a speculative project for the old window, and the next launch
// restores it again alongside the recovered window.

function persistedProjectRoots(window) {
  if (window.projectRootsConfirmed === false) {
    return [...(window.confirmedProjectRoots || [])];
  }
  return [...(window.projectRoots || [])];
}

// Reconcile a window whose renderer declined the speculative roots (the
// saved state was recovered in a new window, or the dialog was
// cancelled): drop back to the last confirmed roots so the old window
// keeps its own project. Returns true if anything was discarded.
function discardUnconfirmedProjectRoots(window) {
  if (window.projectRootsConfirmed !== false) return false;
  window.projectRoots = [...(window.confirmedProjectRoots || [])];
  window.projectRootsConfirmed = true;
  if (window.loadSettings) {
    window.loadSettings.initialProjectRoots = [...window.projectRoots];
  }
  return true;
}

function sameProjectRoots(a, b) {
  const rootsA = [...(a || [])].sort();
  const rootsB = [...(b || [])].sort();
  return (
    rootsA.length === rootsB.length &&
    rootsA.every((root, index) => root === rootsB[index])
  );
}

// Drop duplicate saved windows for the same project roots when one entry
// has no state key (or both have the same key): that is the shape left
// behind when a speculative save recorded the project for the old window
// as well as for the recovered one. Two windows that genuinely share a
// project have distinct state keys and are both kept, as are entries
// with different roots.
function dedupeSavedWindows(windows) {
  const deduped = [];
  for (const savedWindow of windows || []) {
    const duplicateIndex = deduped.findIndex(
      existing =>
        sameProjectRoots(existing.projectRoots, savedWindow.projectRoots) &&
        (!existing.stateKey ||
          !savedWindow.stateKey ||
          existing.stateKey === savedWindow.stateKey)
    );
    if (duplicateIndex === -1) {
      deduped.push(savedWindow);
    } else if (!deduped[duplicateIndex].stateKey && savedWindow.stateKey) {
      // Keep the entry that can restore the saved session.
      deduped[duplicateIndex] = savedWindow;
    }
  }
  return deduped;
}

module.exports = {
  persistedProjectRoots,
  discardUnconfirmedProjectRoots,
  dedupeSavedWindows
};
