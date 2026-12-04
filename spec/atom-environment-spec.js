const { conditionPromise } = require('./helpers/async-spec-helpers');
const fs = require('fs');
const path = require('path');
const temp = require('temp').track();
const { Emitter } = require('event-kit');
const { ipcRenderer } = require('electron');
const AtomEnvironment = require('../src/atom-environment');
const { timeoutPromise: wait } = require('./helpers/async-spec-helpers');

describe('AtomEnvironment', () => {
  describe('window sizing methods', () => {
    describe('::getPosition and ::setPosition', () => {
      let originalPosition = null;
      beforeEach(() => (originalPosition = atom.getPosition()));

      afterEach(() => atom.setPosition(originalPosition.x, originalPosition.y));

      it('sets the position of the window, and can retrieve the position just set', () => {
        atom.setPosition(22, 45);
        expect(atom.getPosition()).toEqual({ x: 22, y: 45 });
      });
    });

    describe('::getSize and ::setSize', () => {
      let originalSize = null;
      beforeEach(() => (originalSize = atom.getSize()));

      afterEach(async () => {
        atom.setSize(originalSize.width, originalSize.height);
      });

      it('sets the size of the window, and can retrieve the size just set', async () => {
        const newWidth = originalSize.width - 12;
        const newHeight = originalSize.height - 23;
        atom.setSize(newWidth, newHeight);
        expect(atom.getSize()).toEqual({ width: newWidth, height: newHeight });
      });
    });
  });

  describe('.isReleasedVersion()', () => {
    it('returns false if the version is a SHA and true otherwise', () => {
      let version = '0.1.0';
      spyOn(atom, 'getVersion').and.callFake(() => version);
      expect(atom.isReleasedVersion()).toBe(true);
      version = '36b5518';
      expect(atom.isReleasedVersion()).toBe(false);
    });
  });

  describe('.versionSatisfies()', () => {
    it('returns appropriately for provided range', () => {
      let testPulsarVersion = '0.1.0';
      spyOn(atom, 'getVersion').and.callFake(() => testPulsarVersion);
      expect(atom.versionSatisfies('>0.2.0')).toBe(false);
      expect(atom.versionSatisfies('>=0.x.x <=2.x.x')).toBe(true);
      expect(atom.versionSatisfies('^0.1.x')).toBe(true);
    });
  });

  describe('loading default config', () => {
    it('loads the default core config schema', () => {
      expect(atom.config.get('core.excludeVcsIgnoredPaths')).toBe(true);
      expect(atom.config.get('core.followSymlinks')).toBe(true);
      expect(atom.config.get('editor.showInvisibles')).toBe(false);
    });
  });

  describe('window onerror handler', () => {
    let devToolsPromise = null;
    beforeEach(() => {
      devToolsPromise = Promise.resolve();
      spyOn(atom, 'openDevTools').and.returnValue(devToolsPromise);
      spyOn(atom, 'executeJavaScriptInDevTools');
    });

    it('will open the dev tools when an error is triggered', async () => {
      try {
        a + 1; // eslint-disable-line no-undef, no-unused-expressions
      } catch (e) {
        window.onerror(e.toString(), 'abc', 2, 3, e);
      }

      await devToolsPromise;
      expect(atom.openDevTools).toHaveBeenCalled();
      expect(atom.executeJavaScriptInDevTools).toHaveBeenCalled();
    });

    describe('::onWillThrowError', () => {
      let willThrowSpy = null;

      beforeEach(() => {
        willThrowSpy = jasmine.createSpy();
      });

      it('is called when there is an error', () => {
        let error = null;
        atom.onWillThrowError(willThrowSpy);
        try {
          a + 1; // eslint-disable-line no-undef, no-unused-expressions
        } catch (e) {
          error = e;
          window.onerror(e.toString(), 'abc', 2, 3, e);
        }

        delete willThrowSpy.calls.mostRecent().args[0].preventDefault;
        expect(willThrowSpy).toHaveBeenCalledWith({
          message: error.toString(),
          url: 'abc',
          line: 2,
          column: 3,
          originalError: error
        });
      });

      it('will not show the devtools when preventDefault() is called', () => {
        willThrowSpy.and.callFake(errorObject => errorObject.preventDefault());
        atom.onWillThrowError(willThrowSpy);

        try {
          a + 1; // eslint-disable-line no-undef, no-unused-expressions
        } catch (e) {
          window.onerror(e.toString(), 'abc', 2, 3, e);
        }

        expect(willThrowSpy).toHaveBeenCalled();
        expect(atom.openDevTools).not.toHaveBeenCalled();
        expect(atom.executeJavaScriptInDevTools).not.toHaveBeenCalled();
      });
    });

    describe('::onDidThrowError', () => {
      let didThrowSpy = null;
      beforeEach(() => (didThrowSpy = jasmine.createSpy()));

      it('is called when there is an error', () => {
        let error = null;
        atom.onDidThrowError(didThrowSpy);
        try {
          a + 1; // eslint-disable-line no-undef, no-unused-expressions
        } catch (e) {
          error = e;
          window.onerror(e.toString(), 'abc', 2, 3, e);
        }
        expect(didThrowSpy).toHaveBeenCalledWith({
          message: error.toString(),
          url: 'abc',
          line: 2,
          column: 3,
          originalError: error
        });
      });
    });

    describe('when an event listener throws', () => {
      let disposable;
      beforeEach(() => {
        // This handler is skipped in spec mode, so we have to call it manually
        // for these tests.
        disposable = atom.installEventHandlerExceptionHandler();
      });
      // The handler list is static on `Emitter`; leaking it would change
      // `emit` behavior for every later spec.
      afterEach(() => disposable.dispose());

      it('still calls later listeners and reports the error', () => {
        const emitter = new Emitter();
        const error = new Error('Test of listener failure');
        const didThrowSpy = jasmine.createSpy('didThrow');
        const laterListener = jasmine.createSpy('laterListener');

        atom.onDidThrowError(didThrowSpy);
        emitter.on('foo', () => { throw error; });
        emitter.on('foo', laterListener);

        expect(() => emitter.emit('foo', 42)).not.toThrow();
        expect(laterListener).toHaveBeenCalledWith(42);
        expect(didThrowSpy).toHaveBeenCalled();
        expect(didThrowSpy.calls.mostRecent().args[0].originalError).toBe(error);
      });
    });

  });

  describe('.assert(condition, message, callback)', () => {
    let errors = null;

    beforeEach(() => {
      errors = [];
      spyOn(atom, 'isReleasedVersion').and.returnValue(true);
      atom.onDidFailAssertion(error => errors.push(error));
    });

    describe('if the condition is false', () => {
      it('notifies onDidFailAssertion handlers with an error object based on the call site of the assertion', () => {
        const result = atom.assert(false, 'a == b');
        expect(result).toBe(false);
        expect(errors.length).toBe(1);
        expect(errors[0].message).toBe('Assertion failed: a == b');
        expect(errors[0].stack).toContain('atom-environment-spec');
      });

      describe('if passed a callback function', () => {
        it("calls the callback with the assertion failure's error object", () => {
          let error = null;
          atom.assert(false, 'a == b', e => (error = e));
          expect(error).toBe(errors[0]);
        });
      });

      describe('if passed metadata', () => {
        it("assigns the metadata on the assertion failure's error object", () => {
          atom.assert(false, 'a == b', { foo: 'bar' });
          expect(errors[0].metadata).toEqual({ foo: 'bar' });
        });
      });

      describe('when Atom has been built from source', () => {
        it('throws an error', () => {
          atom.isReleasedVersion.and.returnValue(false);
          expect(() => atom.assert(false, 'testing')).toThrowError(
            'Assertion failed: testing'
          );
        });
      });
    });

    describe('if the condition is true', () => {
      it('does nothing', () => {
        const result = atom.assert(true, 'a == b');
        expect(result).toBe(true);
        expect(errors).toEqual([]);
      });
    });
  });

  describe('saving and loading', () => {
    beforeEach(() => {
      jasmine.useRealClock();
      atom.enablePersistence = true;
    });

    afterEach(() => {
      atom.enablePersistence = false;
    });

    it('computes the state key based on the current project paths', async () => {
      jasmine.useRealClock();

      const [dir1, dir2] = [temp.mkdirSync('dir1-'), temp.mkdirSync('dir2-')];

      let stateKey = await atom.getWindowStateKey([dir1, dir2]);
      expect(stateKey).toEqual(
        await atom.getAdoptableStateKey([dir1, dir2])
      );
      expect(stateKey).toEqual(
        await atom.getAdoptableStateKey([dir2, dir1])
      );
    });

    // Packages (e.g., `project-plus`) call this synchronously and use the
    // result as a stable identifier for a set of paths.
    it('synchronously returns a deterministic key from `getStateKey`', () => {
      const [dir1, dir2] = [temp.mkdirSync('dir1-'), temp.mkdirSync('dir2-')];

      let stateKey = atom.getStateKey([dir1, dir2]);
      expect(typeof stateKey).toBe('string');
      expect(stateKey).toMatch(/^editor-[0-9a-f]{40}$/);
      expect(atom.getStateKey([dir2, dir1])).toBe(stateKey);
      expect(atom.getStateKey([])).toBeNull();
      expect(atom.getStateKey(null)).toBeNull();
    });

    it('saves state when the CPU is idle after a keydown or mousedown event', async () => {
      jasmine.useRealClock();
      const atomEnv = new AtomEnvironment({
        applicationDelegate: global.atom.applicationDelegate
      });
      const idleCallbacks = [];
      atomEnv.initialize({
        window: {
          requestIdleCallback(callback) {
            idleCallbacks.push(callback);
          },
          addEventListener() {},
          removeEventListener() {}
        },
        document: document.implementation.createHTMLDocument()
      });

      spyOn(atomEnv, 'saveState');

      const keydown = new KeyboardEvent('keydown');
      atomEnv.document.dispatchEvent(keydown);
      await wait(atomEnv.saveStateDebounceInterval);
      idleCallbacks.shift()?.();
      expect(atomEnv.saveState).toHaveBeenCalledWith({ isUnloading: false });
      expect(atomEnv.saveState).not.toHaveBeenCalledWith({ isUnloading: true });

      atomEnv.saveState.calls.reset();
      const mousedown = new MouseEvent('mousedown');
      atomEnv.document.dispatchEvent(mousedown);
      await wait(atomEnv.saveStateDebounceInterval);
      idleCallbacks.shift()?.();
      expect(atomEnv.saveState).toHaveBeenCalledWith({ isUnloading: false });
      expect(atomEnv.saveState).not.toHaveBeenCalledWith({ isUnloading: true });

      atomEnv.destroy();
    });

    it('ignores mousedown/keydown events happening after calling prepareToUnloadEditorWindow', async () => {
      const atomEnv = new AtomEnvironment({
        applicationDelegate: global.atom.applicationDelegate
      });
      const idleCallbacks = [];
      atomEnv.initialize({
        window: {
          requestIdleCallback(callback) {
            idleCallbacks.push(callback);
          },
          addEventListener() {},
          removeEventListener() {}
        },
        document: document.implementation.createHTMLDocument()
      });

      spyOn(atomEnv, 'saveState');

      let mousedown = new MouseEvent('mousedown');
      atomEnv.document.dispatchEvent(mousedown);
      expect(atomEnv.saveState).not.toHaveBeenCalled();
      await atomEnv.prepareToUnloadEditorWindow();
      expect(atomEnv.saveState).toHaveBeenCalledWith({ isUnloading: true });

      await wait(atomEnv.saveStateDebounceInterval);
      idleCallbacks.shift()();
      expect(atomEnv.saveState.calls.count()).toBe(1);

      mousedown = new MouseEvent('mousedown');
      atomEnv.document.dispatchEvent(mousedown);
      await wait(atomEnv.saveStateDebounceInterval);
      idleCallbacks.shift()();
      expect(atomEnv.saveState.calls.count()).toBe(1);

      atomEnv.destroy();
    });

    it('serializes the project state with all the options supplied in saveState', async () => {
      spyOn(atom.project, 'serialize').and.returnValue({ foo: 42 });

      await atom.saveState({ anyOption: 'any option' });
      expect(atom.project.serialize.calls.count()).toBe(1);
      expect(atom.project.serialize.calls.mostRecent().args[0]).toEqual({
        anyOption: 'any option'
      });
    });

    it('serializes the text editor registry', async () => {
      await atom.packages.activatePackage('language-text');
      const editor = await atom.workspace.open('sample.js');
      expect(atom.grammars.assignLanguageMode(editor, 'text.plain')).toBe(true);

      const atom2 = new AtomEnvironment({
        applicationDelegate: atom.applicationDelegate,
        window: document.createElement('div'),
        document: Object.assign(document.createElement('div'), {
          body: document.createElement('div'),
          head: document.createElement('div')
        })
      });
      atom2.initialize({ document, window });

      await atom2.deserialize(atom.serialize());
      await atom2.packages.activatePackage('language-text');
      const editor2 = atom2.workspace.getActiveTextEditor();
      expect(
        editor2
          .getBuffer()
          .getLanguageMode()
          .getLanguageId()
      ).toBe('text.plain');
      atom2.destroy();
    });

    describe('deserialization failures', () => {
      it('propagates unrecognized project state restoration failures', async () => {
        let err;
        spyOn(atom.project, 'deserialize').and.callFake(() => {
          err = new Error('deserialization failure');
          return Promise.reject(err);
        });
        spyOn(atom.notifications, 'addError');

        await atom.deserialize({ project: 'should work' });
        expect(atom.notifications.addError).toHaveBeenCalledWith(
          'Unable to deserialize project',
          {
            description: 'deserialization failure',
            stack: err.stack
          }
        );
      });

      it('disregards missing project folder errors', async () => {
        spyOn(atom.project, 'deserialize').and.callFake(() => {
          const err = new Error('deserialization failure');
          err.missingProjectPaths = ['nah'];
          return Promise.reject(err);
        });
        spyOn(atom.notifications, 'addError');

        await atom.deserialize({ project: 'should work' });
        expect(atom.notifications.addError).not.toHaveBeenCalled();
      });
    });
  });

  describe('openInitialEmptyEditorIfNecessary', () => {
    describe('when there are no paths set', () => {
      beforeEach(() =>
        spyOn(atom, 'getLoadSettings').and.returnValue({ hasOpenFiles: false })
      );

      it('opens an empty buffer', () => {
        spyOn(atom.workspace, 'open');
        atom.openInitialEmptyEditorIfNecessary();
        expect(atom.workspace.open).toHaveBeenCalledWith(null, {
          pending: true
        });
      });

      it('does not open an empty buffer when a buffer is already open', async () => {
        await atom.workspace.open();
        spyOn(atom.workspace, 'open');
        atom.openInitialEmptyEditorIfNecessary();
        expect(atom.workspace.open).not.toHaveBeenCalled();
      });

      it('does not open an empty buffer when core.openEmptyEditorOnStart is false', () => {
        atom.config.set('core.openEmptyEditorOnStart', false);
        spyOn(atom.workspace, 'open');
        atom.openInitialEmptyEditorIfNecessary();
        expect(atom.workspace.open).not.toHaveBeenCalled();
      });
    });

    describe('when the project has a path', () => {
      beforeEach(() => {
        spyOn(atom, 'getLoadSettings').and.returnValue({ hasOpenFiles: true });
        spyOn(atom.workspace, 'open');
      });

      it('does not open an empty buffer', () => {
        atom.openInitialEmptyEditorIfNecessary();
        expect(atom.workspace.open).not.toHaveBeenCalled();
      });
    });
  });

  describe('adding a project folder', () => {
    it('does nothing if the user dismisses the file picker', () => {
      const projectRoots = atom.project.getPaths();
      spyOn(atom, 'pickFolder').and.callFake(callback => callback(null));
      atom.addProjectFolder();
      expect(atom.project.getPaths()).toEqual(projectRoots);
    });

    describe('when there is no saved state for the added folders', () => {
      beforeEach(() => {
        spyOn(atom, 'loadState').and.returnValue(Promise.resolve(null));
        spyOn(atom, 'attemptRestoreProjectStateForPaths');
      });

      it('adds the selected folder to the project', async () => {
        atom.project.setPaths([]);
        const tempDirectory = temp.mkdirSync('a-new-directory');
        spyOn(atom, 'pickFolder').and.callFake(callback =>
          callback([tempDirectory])
        );
        await atom.addProjectFolder();
        expect(atom.project.getPaths()).toEqual([tempDirectory]);
        expect(atom.attemptRestoreProjectStateForPaths).not.toHaveBeenCalled();
      });
    });

    describe('when there is saved state for the relevant directories', () => {
      const state = Symbol('savedState');

      beforeEach(() => {
        // Stub this first: if any later setup throws, the spec would otherwise
        // call the real `pickFolder` and open a native dialog.
        spyOn(atom, 'pickFolder').and.callFake(callback =>
          callback([__dirname])
        );
        spyOn(atom, 'getAdoptableStateKey').and.callFake(dirs => Promise.resolve(dirs.join(':')));
        spyOn(atom, 'loadState').and.callFake((key) => key === __dirname ? state : null);
        spyOn(atom, 'attemptRestoreProjectStateForPaths');
        atom.project.setPaths([]);
      });

      describe('when there are no project folders', () => {
        it('attempts to restore the project state', async () => {
          await atom.addProjectFolder();
          expect(atom.attemptRestoreProjectStateForPaths).toHaveBeenCalledWith(
            state,
            [__dirname]
          );
          expect(atom.project.getPaths()).toEqual([]);
        });
      });

      describe('when there are already project folders', () => {
        const openedPath = path.join(__dirname, 'fixtures');

        beforeEach(() => atom.project.setPaths([openedPath]));

        it('does not attempt to restore the project state, instead adding the project paths', async () => {
          await atom.addProjectFolder();
          expect(
            atom.attemptRestoreProjectStateForPaths
          ).not.toHaveBeenCalled();
          expect(atom.project.getPaths()).toEqual([openedPath, __dirname]);
        });
      });
    });
  });

  describe('attemptRestoreProjectStateForPaths(state, projectPaths, filesToOpen)', () => {
    describe('when the window is clean (empty or has only unnamed, unmodified buffers)', () => {
      beforeEach(async () => {
        // Unnamed, unmodified buffer doesn't count toward "clean"-ness
        await atom.workspace.open();
      });

      it('automatically restores the saved state into the current environment', async () => {
        const projectPath = temp.mkdirSync();
        const filePath1 = path.join(projectPath, 'file-1');
        const filePath2 = path.join(projectPath, 'file-2');
        const filePath3 = path.join(projectPath, 'file-3');
        fs.writeFileSync(filePath1, 'abc');
        fs.writeFileSync(filePath2, 'def');
        fs.writeFileSync(filePath3, 'ghi');

        const env1 = new AtomEnvironment({
          applicationDelegate: atom.applicationDelegate
        });
        env1.project.setPaths([projectPath]);
        await env1.workspace.open(filePath1);
        await env1.workspace.open(filePath2);
        await env1.workspace.open(filePath3);
        const env1State = env1.serialize();
        env1.destroy();

        const env2 = new AtomEnvironment({
          applicationDelegate: atom.applicationDelegate
        });
        await env2.attemptRestoreProjectStateForPaths(
          env1State,
          [projectPath],
          [filePath2]
        );
        const restoredURIs = env2.workspace.getPaneItems().map(p => p.getURI());
        expect(restoredURIs).toEqual([filePath1, filePath2, filePath3]);
        env2.destroy();
      });

      describe('when a dock has a non-text editor', () => {
        it("doesn't prompt the user to restore state", () => {
          const dock = atom.workspace.getLeftDock();
          dock.getActivePane().addItem({
            getTitle() {
              return 'title';
            },
            element: document.createElement('div')
          });
          const state = {};
          spyOn(atom, 'confirm');
          atom.attemptRestoreProjectStateForPaths(
            state,
            [__dirname],
            [__filename]
          );
          expect(atom.confirm).not.toHaveBeenCalled();
        });
      });
    });

    describe('when the window is dirty', () => {
      let editor;

      beforeEach(async () => {
        editor = await atom.workspace.open();
        editor.setText('new editor');
      });

      describe('when a dock has a modified editor', () => {
        it('prompts the user to restore the state', () => {
          const dock = atom.workspace.getLeftDock();
          dock.getActivePane().addItem(editor);
          spyOn(atom, 'confirm').and.returnValue(1);
          spyOn(atom.project, 'addPath');
          spyOn(atom.workspace, 'open');
          const state = Symbol('state');
          atom.attemptRestoreProjectStateForPaths(
            state,
            [__dirname],
            [__filename]
          );
          expect(atom.confirm).toHaveBeenCalled();
        });
      });

      it('prompts the user to restore the state in a new window, discarding it and adding folder to current window', async () => {
        jasmine.useRealClock();
        spyOn(atom, 'confirm').and.callFake((options, callback) => callback(1));
        spyOn(atom.project, 'addPaths');
        spyOn(atom.workspace, 'open');
        const state = Symbol('state');

        atom.attemptRestoreProjectStateForPaths(
          state,
          [__dirname],
          [__filename]
        );
        expect(atom.confirm).toHaveBeenCalled();
        await conditionPromise(() => atom.project.addPaths.calls.count() === 1);

        expect(atom.project.addPaths).toHaveBeenCalledWith([__dirname]);
        expect(atom.workspace.open.calls.count()).toBe(1);
        expect(atom.workspace.open).toHaveBeenCalledWith(__filename);
      });

      it('prompts the user to restore the state in a new window, opening a new window', async () => {
        jasmine.useRealClock();
        spyOn(atom, 'confirm').and.callFake((options, callback) => callback(0));
        spyOn(atom, 'open');
        const state = Symbol('state');

        atom.attemptRestoreProjectStateForPaths(
          state,
          [__dirname],
          [__filename]
        );
        expect(atom.confirm).toHaveBeenCalled();
        await conditionPromise(() => atom.open.calls.count() === 1);
        expect(atom.open).toHaveBeenCalledWith({
          pathsToOpen: [__dirname, __filename],
          newWindow: true,
          devMode: atom.inDevMode(),
          safeMode: atom.inSafeMode()
        });
      });
    });
  });

  describe('::unloadEditorWindow()', () => {
    it('saves the BlobStore so it can be loaded after reload', () => {
      const configDirPath = temp.mkdirSync('atom-spec-environment');
      const fakeBlobStore = jasmine.createSpyObj('blob store', ['save']);
      const atomEnvironment = new AtomEnvironment({
        applicationDelegate: atom.applicationDelegate,
        enablePersistence: true
      });
      atomEnvironment.initialize({
        configDirPath,
        blobStore: fakeBlobStore,
        window,
        document
      });

      atomEnvironment.unloadEditorWindow();

      expect(fakeBlobStore.save).toHaveBeenCalled();

      atomEnvironment.destroy();
    });
  });

  describe('::destroy()', () => {
    it('does not throw exceptions when unsubscribing from ipc events (regression)', async () => {
      jasmine.useRealClock();
      const fakeDocument = {
        addEventListener() {},
        removeEventListener() {},
        head: document.createElement('head'),
        body: document.createElement('body')
      };
      const atomEnvironment = new AtomEnvironment({
        applicationDelegate: atom.applicationDelegate
      });
      atomEnvironment.initialize({ window, document: fakeDocument });
      spyOn(atomEnvironment.packages, 'loadPackages').and.returnValue(
        Promise.resolve()
      );
      spyOn(atomEnvironment.packages, 'activate').and.returnValue(Promise.resolve());
      spyOn(atomEnvironment, 'displayWindow').and.returnValue(Promise.resolve());
      await atomEnvironment.startEditorWindow();
      atomEnvironment.unloadEditorWindow();
      atomEnvironment.destroy();
    });
  });

  describe('::whenShellEnvironmentLoaded()', () => {
    let atomEnvironment, envLoaded, spy;

    beforeEach(() => {
      let resolvePromise = null;
      const promise = new Promise(resolve => {
        resolvePromise = resolve;
      });
      envLoaded = () => {
        resolvePromise();
        return promise;
      };
      atomEnvironment = new AtomEnvironment({
        applicationDelegate: atom.applicationDelegate,
        updateProcessEnv() {
          return promise;
        }
      });
      atomEnvironment.initialize({ window, document });
      spy = jasmine.createSpy();
    });

    afterEach(() => atomEnvironment.destroy());

    it('is triggered once the shell environment is loaded', async () => {
      atomEnvironment.whenShellEnvironmentLoaded(spy);
      atomEnvironment.updateProcessEnvAndTriggerHooks();
      await envLoaded();
      expect(spy).toHaveBeenCalled();
    });

    it('triggers the callback immediately if the shell environment is already loaded', async () => {
      atomEnvironment.updateProcessEnvAndTriggerHooks();
      await envLoaded();
      atomEnvironment.whenShellEnvironmentLoaded(spy);
      expect(spy).toHaveBeenCalled();
    });
  });

  describe('::openLocations(locations)', () => {
    beforeEach(() => {
      atom.project.setPaths([]);
    });

    describe('when there is no saved state', () => {
      beforeEach(() => {
        spyOn(atom, 'loadState').and.returnValue(Promise.resolve(null));
      });

      describe('when the opened path exists', () => {
        it('opens a file', async () => {
          const pathToOpen = __filename;
          await atom.openLocations([
            { pathToOpen, exists: true, isFile: true }
          ]);
          expect(atom.project.getPaths()).toEqual([]);
        });

        it('opens a directory as a project folder', async () => {
          const pathToOpen = __dirname;
          await atom.openLocations([
            { pathToOpen, exists: true, isDirectory: true }
          ]);
          expect(atom.workspace.getTextEditors().map(e => e.getPath())).toEqual(
            []
          );
          expect(atom.project.getPaths()).toEqual([pathToOpen]);
        });
      });

      describe('when the opened path does not exist', () => {
        it('opens it as a new file', async () => {
          const pathToOpen = path.join(
            __dirname,
            'this-path-does-not-exist.txt'
          );
          await atom.openLocations([{ pathToOpen, exists: false }]);
          expect(atom.workspace.getTextEditors().map(e => e.getPath())).toEqual(
            [pathToOpen]
          );
          expect(atom.project.getPaths()).toEqual([]);
        });

        it('may be required to be an existing directory', async () => {
          spyOn(atom.notifications, 'addWarning');

          const nonExistent = path.join(__dirname, 'no');
          const existingFile = __filename;
          const existingDir = path.join(__dirname, 'fixtures');

          await atom.openLocations([
            { pathToOpen: nonExistent, isDirectory: true },
            { pathToOpen: existingFile, isDirectory: true },
            { pathToOpen: existingDir, isDirectory: true }
          ]);

          expect(atom.workspace.getTextEditors()).toEqual([]);
          expect(atom.project.getPaths()).toEqual([existingDir]);

          expect(atom.notifications.addWarning).toHaveBeenCalled();
          expect(
            atom.notifications.addWarning.calls.mostRecent().args[0],
          ).toEqual("Unable to open project folders");

          expect(
            atom.notifications.addWarning.calls.mostRecent().args[1],
          ).toEqual(
            jasmine.objectContaining({
              description: `The directories \`${nonExistent}\` and \`${existingFile}\` do not exist.`,
              dismissable: true,
              buttons: jasmine.arrayContaining([
                jasmine.objectContaining({
                  text: "Remove all",
                  onDidClick: jasmine.any(Function),
                }),
                jasmine.objectContaining({
                  text: "Skip for now",
                  onDidClick: jasmine.any(Function),
                }),
              ]),
            }),
          );
        });
      });

      describe('when the opened path is handled by a registered directory provider', () => {
        let serviceDisposable;

        beforeEach(() => {
          serviceDisposable = atom.packages.serviceHub.provide(
            'atom.directory-provider',
            '0.1.0',
            {
              directoryForURISync(uri) {
                if (uri.startsWith('remote://')) {
                  return {
                    getPath() {
                      return uri;
                    }
                  };
                } else {
                  return null;
                }
              }
            }
          );
        });

        afterEach(() => {
          serviceDisposable.dispose();
        });

        it("adds it to the project's paths as is", async () => {
          const pathToOpen = 'remote://server:7644/some/dir/path';
          spyOn(atom.project, 'addPaths');
          await atom.openLocations([{ pathToOpen }]);
          expect(atom.project.addPaths).toHaveBeenCalledWith(new Set([pathToOpen]));
        });
      });
    });

    describe('when there is saved state for the relevant directories', () => {
      const state = Symbol('savedState');

      beforeEach(() => {
        spyOn(atom, 'getAdoptableStateKey').and.callFake(dirs => Promise.resolve(dirs.join(':')));
        spyOn(atom, 'loadState').and.callFake(function (key) {
          if (key === __dirname) {
            return Promise.resolve(state);
          } else {
            return Promise.resolve(null);
          }
        });
        spyOn(atom, 'attemptRestoreProjectStateForPaths');
      });

      describe('when there are no project folders', () => {
        it('attempts to restore the project state', async () => {
          const pathToOpen = __dirname;
          await atom.openLocations([{ pathToOpen, isDirectory: true }]);
          expect(atom.attemptRestoreProjectStateForPaths).toHaveBeenCalledWith(
            state,
            [pathToOpen],
            []
          );
          expect(atom.project.getPaths()).toEqual([]);
        });

        it('includes missing mandatory project folders in computation of initial state key', async () => {
          const existingDir = path.join(__dirname, 'fixtures');
          const missingDir = path.join(__dirname, 'no');

          atom.loadState.and.callFake(function (key) {
            if (key === `${existingDir}:${missingDir}`) {
              return Promise.resolve(state);
            } else {
              return Promise.resolve(null);
            }
          });

          await atom.openLocations([
            { pathToOpen: existingDir },
            { pathToOpen: missingDir, isDirectory: true }
          ]);

          expect(atom.attemptRestoreProjectStateForPaths).toHaveBeenCalledWith(
            state,
            [existingDir],
            []
          );
          expect(atom.project.getPaths(), [existingDir]);
        });

        it('opens the specified files', async () => {
          await atom.openLocations([
            { pathToOpen: __dirname, isDirectory: true },
            { pathToOpen: __filename }
          ]);
          expect(atom.attemptRestoreProjectStateForPaths).toHaveBeenCalledWith(
            state,
            [__dirname],
            [__filename]
          );
          expect(atom.project.getPaths()).toEqual([]);
        });
      });

      describe('when there are already project folders', () => {
        beforeEach(() => atom.project.setPaths([__dirname]));

        it('does not attempt to restore the project state, instead adding the project paths', async () => {
          const pathToOpen = path.join(__dirname, 'fixtures');
          await atom.openLocations([
            { pathToOpen, exists: true, isDirectory: true }
          ]);
          expect(
            atom.attemptRestoreProjectStateForPaths
          ).not.toHaveBeenCalled();
          expect(atom.project.getPaths()).toEqual([__dirname, pathToOpen]);
        });

        it('opens the specified files', async () => {
          const pathToOpen = path.join(__dirname, 'fixtures');
          const fileToOpen = path.join(pathToOpen, 'michelle-is-awesome.txt');
          await atom.openLocations([
            { pathToOpen, exists: true, isDirectory: true },
            { pathToOpen: fileToOpen, exists: true, isFile: true }
          ]);
          expect(
            atom.attemptRestoreProjectStateForPaths
          ).not.toHaveBeenCalledWith(state, [pathToOpen], [fileToOpen]);
          expect(atom.project.getPaths()).toEqual([__dirname, pathToOpen]);
        });
      });
    });
  });

  describe('::getReleaseChannel()', () => {
    let version;

    beforeEach(() => {
      spyOn(atom, 'getVersion').and.callFake(() => version);
    });

    it('returns the correct channel based on the version number', () => {
      version = '1.5.6';
      expect(atom.getReleaseChannel()).toBe('stable');

      version = '1.5.0-beta10';
      expect(atom.getReleaseChannel()).toBe('beta');

      version = '1.7.0-dev-5340c91';
      expect(atom.getReleaseChannel()).toBe('dev');
    });
  });

  describe('::trashItem()', () => {
    let fileToBeTrashed, tempDir;
    beforeEach(() => {
      tempDir = temp.mkdirSync('trash-item-');
      fileToBeTrashed = path.join(tempDir, 'file-1.txt');
      fs.writeFileSync(fileToBeTrashed, 'test file');
    });

    it('trashes the file', async () => {
      expect(fs.existsSync(fileToBeTrashed)).toBe(true);
      await atom.trashItem(fileToBeTrashed);
      expect(fs.existsSync(fileToBeTrashed)).toBe(false);
    });

    it('rejects when asked to trash a nonexistent file', async () => {
      let nonexistentFile = path.join(tempDir, 'zzyzx.txt');
      expect(fs.existsSync(nonexistentFile)).toBe(false);
      let outcome = undefined;
      // Assert that the `catch` clause was hit. (`expect().toThrow()` does not
      // work with async functions.)
      try {
        await atom.trashItem(nonexistentFile);
        outcome = 'success';
      } catch (error) {
        outcome = 'failure';
      } finally {
        expect(outcome).toBe('failure');
      }
    });
  });

  describe('::openPath()', () => {
    // We can't test the success case without launching an external
    // application.
    it('rejects when asked to open a nonexistent path', async () => {
      const tempDir = temp.mkdirSync('open-path-');
      const nonexistentPath = path.join(tempDir, 'zzyzx.txt');
      expect(fs.existsSync(nonexistentPath)).toBe(false);

      // `atom.openPath` checks for the path's existence before asking the
      // system to open it — otherwise, on Windows, the system would show an
      // error dialog and wait for the user to dismiss it. The resulting
      // error's `code` must also survive the trip from the main process.
      let error;
      try {
        await atom.openPath(nonexistentPath);
      } catch (e) {
        error = e;
      }
      expect(error).toEqual(jasmine.any(Error));
      expect(error?.message).toBeTruthy();
      expect(error?.code).toBe('ENOENT');
    });
  });

  describe('::beep()', () => {
    // We can't hear the beep. But since Electron 35, calling `shell.beep` from
    // a renderer process segfaults it on Linux, so we really do beep here: if
    // beeping regresses, these specs crash the renderer rather than pass.

    it('beeps when `core.audioBeep` is enabled', async () => {
      atom.config.set('core.audioBeep', true);
      spyOn(atom.applicationDelegate, 'playBeepSound').and.callThrough();
      const didBeep = jasmine.createSpy('did-beep');
      atom.onDidBeep(didBeep);

      atom.beep();
      expect(atom.applicationDelegate.playBeepSound).toHaveBeenCalled();
      expect(didBeep).toHaveBeenCalled();

      // The beep itself happens in the main process. Make a round trip there
      // so that it has run before this spec finishes.
      await ipcRenderer.invoke('getScrollbarStyle');
    });

    it('emits `did-beep` without making a sound when `core.audioBeep` is disabled', () => {
      atom.config.set('core.audioBeep', false);
      spyOn(atom.applicationDelegate, 'playBeepSound');
      const didBeep = jasmine.createSpy('did-beep');
      atom.onDidBeep(didBeep);

      atom.beep();
      expect(atom.applicationDelegate.playBeepSound).not.toHaveBeenCalled();
      expect(didBeep).toHaveBeenCalled();
    });
  });
});
