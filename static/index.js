(function () {
  // Define the window start time before the requires so we get a more accurate
  // window:start marker.
  const startWindowTime = Date.now();

  const electron = require('electron');
  const remote = require('@electron/remote');
  const path = require('path');
  const Module = require('module');
  const getWindowLoadSettings = require('../src/get-window-load-settings');
  const { getReleaseChannel } = require('../src/get-app-details.js');
  const StartupTime = require('../src/startup-time');
  const entryPointDirPath = __dirname;
  let blobStore = null;

  const startupMarkers = remote.getCurrentWindow().startupMarkers;

  if (startupMarkers) {
    StartupTime.importData(startupMarkers);
  }
  StartupTime.addMarker('window:start', startWindowTime);

  window.onload = async function () {
    try {
      StartupTime.addMarker('window:onload:start');
      const startTime = Date.now();
      await require('second-mate').ready;

      process.on('unhandledRejection', function (error, promise) {
        console.error(
          'Unhandled promise rejection %o with error: %o',
          promise,
          error
        );
      });

      // Normalize to make sure drive letter case is consistent on Windows
      process.resourcesPath = path.normalize(process.resourcesPath);

      setupAtomHome();
      const devMode =
        getWindowLoadSettings().devMode ||
        !getWindowLoadSettings().resourcePath.startsWith(
          process.resourcesPath + path.sep
        );

      // Set `PULSAR_NATIVE_COMPILE_CACHE=off` to skip the native compile
      // cache; module compilation is still timed so the two modes can be
      // compared. When disabled, the blob store is neither loaded nor saved,
      // so its contents survive for the next run with the cache enabled.
      const NativeCompileCache = require('../src/native-compile-cache');
      if (process.env.PULSAR_NATIVE_COMPILE_CACHE === 'off') {
        NativeCompileCache.installTimingOnly();
      } else {
        const FileSystemBlobStore = require('../src/file-system-blob-store');
        StartupTime.addMarker('window:blob-store-load:start');
        const blobStoreLoadStart = performance.now();
        blobStore = FileSystemBlobStore.load(
          path.join(process.env.ATOM_HOME, 'blob-store')
        );
        NativeCompileCache.stats.blobStoreLoadMs =
          performance.now() - blobStoreLoadStart;
        StartupTime.addMarker('window:blob-store-load:end');

        NativeCompileCache.setCacheStore(blobStore);
        NativeCompileCache.setV8Version(process.versions.v8);
        NativeCompileCache.install();
      }

      if (getWindowLoadSettings().profileStartup) {
        profileStartup(Date.now() - startTime);
      } else {
        StartupTime.addMarker('window:setup-window:start');
        setupWindow().then(() => {
          StartupTime.addMarker('window:setup-window:end');
        });
        setLoadTime(Date.now() - startTime);
      }
    } catch (error) {
      handleSetupError(error);
    }
    StartupTime.addMarker('window:onload:end');
  };

  function setLoadTime(loadTime) {
    if (global.atom) {
      global.atom.loadTime = loadTime;
    }
  }

  function handleSetupError(error) {
    const currentWindow = remote.getCurrentWindow();
    currentWindow.setSize(800, 600);
    currentWindow.center();
    currentWindow.show();
    currentWindow.openDevTools();
    console.error(error.stack || error);
  }

  function setupWindow() {
    // Measured from here rather than from `window:start` so that the figure
    // isn't inflated by the DevTools wait under `--profile-startup`.
    const setupWindowStart = performance.now();
    const elapsed = () => Math.round(performance.now() - setupWindowStart);
    const CompileCache = require('../src/compile-cache');
    CompileCache.setAtomHomeDirectory(process.env.ATOM_HOME);
    CompileCache.install(process.resourcesPath, require);

    const ModuleCache = require('../src/module-cache');
    ModuleCache.register(getWindowLoadSettings());

    require('document-register-element');

    const Grim = require('grim');
    const documentRegisterElement = document.registerElement;

    document.registerElement = (type, options) => {
      Grim.deprecate(
        'Use `customElements.define` instead of `document.registerElement` see https://javascript.info/custom-elements'
      );

      return documentRegisterElement(type, options);
    };

    const { userSettings, appVersion } = getWindowLoadSettings();

    const CSON = require('season');
    CSON.setCacheDir(path.join(CompileCache.getCacheDirectory(), 'cson'));

    const initScriptPath = path.relative(
      entryPointDirPath,
      getWindowLoadSettings().windowInitializationScript
    );
    const initialize = require(initScriptPath);

    StartupTime.addMarker('window:initialize:start');

    // Skipping the preload moves work past the point where the window is
    // shown, so also report when the initial packages finish activating.
    // (`global.atom` doesn't exist yet in spec windows.)
    if (global.atom) {
      global.atom.packages.onDidActivateInitialPackages(() => {
        const { modules } = require('../src/native-compile-cache').getStats();
        console.log(
          `[Startup] packages activated ${elapsed()}ms; ${modules} modules`
        );
      });
    }

    return initialize({ blobStore: blobStore }).then(function () {
      StartupTime.addMarker('window:initialize:end');
      const NativeCompileCache = require('../src/native-compile-cache');
      // Snapshot now; modules required lazily after startup keep adding to
      // the live stats.
      global.nativeCompileCacheStartupStats = {
        ...NativeCompileCache.getStats(),
        setupWindowMs: elapsed()
      };
      const [windowShown] = performance.getEntriesByName('window-shown');
      const windowShownMs = windowShown
        ? Math.round(windowShown.startTime - setupWindowStart)
        : null;
      const preload =
        process.env.PULSAR_PRELOAD_PACKAGES === 'off' ? 'off' : 'on';
      console.log(
        `${NativeCompileCache.getSummary()}; setupWindow ${
          global.nativeCompileCacheStartupStats.setupWindowMs
        }ms; preload ${preload}; window shown ${windowShownMs}ms`
      );
      electron.ipcRenderer.send('window-command', 'window:loaded');
    });
  }

  function profileStartup(initialTime) {
    function profile() {
      console.profile('startup');
      const startTime = Date.now();
      setupWindow().then(function () {
        setLoadTime(Date.now() - startTime + initialTime);
        console.profileEnd('startup');
        console.log(
          'Switch to the Profiles tab to view the created startup profile'
        );
      });
    }

    const webContents = remote.getCurrentWindow().webContents;
    if (webContents.devToolsWebContents) {
      profile();
    } else {
      webContents.once('devtools-opened', () => {
        setTimeout(profile, 1000);
      });
      webContents.openDevTools();
    }
  }

  function setupAtomHome() {
    if (process.env.ATOM_HOME) {
      return;
    }

    // Ensure ATOM_HOME is always set before anything else is required
    // This is because of a difference in Linux not inherited between browser and render processes
    // https://github.com/atom/atom/issues/5412
    if (getWindowLoadSettings() && getWindowLoadSettings().atomHome) {
      process.env.ATOM_HOME = getWindowLoadSettings().atomHome;
    }
  }
})();
