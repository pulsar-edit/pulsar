/* globals assert */

const {
  persistedProjectRoots,
  discardUnconfirmedProjectRoots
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
});
