/* globals assert */

const {
  persistedProjectRoots,
  discardUnconfirmedProjectRoots,
  dedupeSavedWindows
} = require('../../src/main-process/window-options');

describe('window-options', function() {
  describe('persistedProjectRoots', function() {
    it('returns the roots of a confirmed window', function() {
      const window = {
        projectRoots: ['/a'],
        confirmedProjectRoots: ['/a'],
        projectRootsConfirmed: true
      };
      assert.deepEqual(persistedProjectRoots(window), ['/a']);
    });

    it('returns only the last confirmed roots while new roots are unconfirmed', function() {
      const window = {
        projectRoots: ['/a', '/b'],
        confirmedProjectRoots: ['/a'],
        projectRootsConfirmed: false
      };
      assert.deepEqual(persistedProjectRoots(window), ['/a']);
    });

    it('returns no roots for an empty window with unconfirmed roots', function() {
      const window = {
        projectRoots: ['/b'],
        confirmedProjectRoots: [],
        projectRootsConfirmed: false
      };
      assert.deepEqual(persistedProjectRoots(window), []);
    });
  });

  describe('discardUnconfirmedProjectRoots', function() {
    it('restores the old window to its confirmed roots', function() {
      const window = {
        projectRoots: ['/a', '/b'],
        confirmedProjectRoots: ['/a'],
        projectRootsConfirmed: false,
        loadSettings: { initialProjectRoots: ['/a', '/b'] }
      };
      assert.isTrue(discardUnconfirmedProjectRoots(window));
      assert.deepEqual(window.projectRoots, ['/a']);
      assert.isTrue(window.projectRootsConfirmed);
      assert.deepEqual(window.loadSettings.initialProjectRoots, ['/a']);
    });

    it('does nothing for a confirmed window', function() {
      const window = {
        projectRoots: ['/a'],
        confirmedProjectRoots: ['/a'],
        projectRootsConfirmed: true,
        loadSettings: { initialProjectRoots: ['/a'] }
      };
      assert.isFalse(discardUnconfirmedProjectRoots(window));
      assert.deepEqual(window.projectRoots, ['/a']);
    });
  });

  describe('dedupeSavedWindows', function() {
    it('drops a duplicate entry with no state key, keeping the keyed one', function() {
      const windows = dedupeSavedWindows([
        { projectRoots: ['/b'], stateKey: null },
        { projectRoots: ['/b'], stateKey: 'editor-key' }
      ]);
      assert.deepEqual(windows, [
        { projectRoots: ['/b'], stateKey: 'editor-key' }
      ]);
    });

    it('drops a duplicate entry saved after the keyed one', function() {
      const windows = dedupeSavedWindows([
        { projectRoots: ['/b'], stateKey: 'editor-key' },
        { projectRoots: ['/b'], stateKey: null }
      ]);
      assert.deepEqual(windows, [
        { projectRoots: ['/b'], stateKey: 'editor-key' }
      ]);
    });

    it('keeps two windows sharing roots with distinct state keys', function() {
      const windows = dedupeSavedWindows([
        { projectRoots: ['/b'], stateKey: 'editor-one' },
        { projectRoots: ['/b'], stateKey: 'editor-two' }
      ]);
      assert.lengthOf(windows, 2);
    });

    it('keeps windows with different roots', function() {
      const windows = dedupeSavedWindows([
        { projectRoots: [], stateKey: null },
        { projectRoots: ['/b'], stateKey: 'editor-key' }
      ]);
      assert.lengthOf(windows, 2);
    });
  });
});
