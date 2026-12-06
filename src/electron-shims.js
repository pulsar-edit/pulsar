const path = require('path');
const electron = require('electron');

const dirname = path.dirname;
path.dirname = function (path) {
  if (typeof path !== 'string') {
    path = '' + path;
    const Grim = require('grim');
    Grim.deprecate('Argument to `path.dirname` must be a string');
  }

  return dirname(path);
};

const extname = path.extname;
path.extname = function (path) {
  if (typeof path !== 'string') {
    path = '' + path;
    const Grim = require('grim');
    Grim.deprecate('Argument to `path.extname` must be a string');
  }

  return extname(path);
};

const basename = path.basename;
path.basename = function (path, ext) {
  if (
    typeof path !== 'string' ||
    (ext !== undefined && typeof ext !== 'string')
  ) {
    path = '' + path;
    const Grim = require('grim');
    Grim.deprecate('Arguments to `path.basename` must be strings');
  }

  return basename(path, ext);
};

electron.ipcRenderer.sendChannel = function () {
  const Grim = require('grim');
  Grim.deprecate('Use `ipcRenderer.send` instead of `ipcRenderer.sendChannel`');
  return this.send.apply(this, arguments);
};

function oldRemoteRequire(remote) {
  const remoteRequire = remote.require.bind(remote)

  return (moduleName) => {
    const Grim = require('grim');
    switch (moduleName) {
      case 'menu':
        Grim.deprecate('Use `remote.Menu` instead of `remote.require("menu")`');
        return remote.Menu;
      case 'menu-item':
        Grim.deprecate(
          'Use `remote.MenuItem` instead of `remote.require("menu-item")`'
        );
        return remote.MenuItem;
      case 'browser-window':
        Grim.deprecate(
          'Use `remote.BrowserWindow` instead of `remote.require("browser-window")`'
        );
        return remote.BrowserWindow;
      case 'dialog':
        Grim.deprecate(
          'Use `remote.Dialog` instead of `remote.require("dialog")`'
        );
        return remote.Dialog;
      case 'app':
        Grim.deprecate('Use `remote.app` instead of `remote.require("app")`');
        return remote.app;
      case 'crash-reporter':
        Grim.deprecate(
          'Use `remote.crashReporter` instead of `remote.require("crashReporter")`'
        );
        return remote.crashReporter;
      case 'global-shortcut':
        Grim.deprecate(
          'Use `remote.globalShortcut` instead of `remote.require("global-shortcut")`'
        );
        return remote.globalShortcut;
      case 'clipboard':
        Grim.deprecate(
          'Use `remote.clipboard` instead of `remote.require("clipboard")`'
        );
        return remote.clipboard;
      case 'native-image':
        Grim.deprecate(
          'Use `remote.nativeImage` instead of `remote.require("native-image")`'
        );
        return remote.nativeImage;
      case 'tray':
        Grim.deprecate('Use `remote.Tray` instead of `remote.require("tray")`');
        return remote.Tray;
      default:
        return remoteRequire(moduleName);
    }
  }
}

if (!electron._remotePatched) {
  // This makes it possible to be checked directly, but it won't be enumerated
  // as a property when introspecting.
  Object.defineProperty(electron, '_remotePatched', { value: true });

  if (electron.remote) {
    electron.remote.require = oldRemoteRequire(electron.remote);
  } else {
    let cachedRemote;
    Object.defineProperty(electron, 'remote', {
      // Make this enumerable so that `import * as electron from 'electron'`
      // catches it. Some packages still depend on being able to access
      // `electron.remote` this way.
      enumerable: true,
      configurable: true,
      get() {
        const Grim = require('grim');
        Grim.deprecate("electron.remote is deprecated and removed! Use require('@electron/remote') instead");
        if (!cachedRemote) {
          cachedRemote = require('@electron/remote');
          cachedRemote.require = oldRemoteRequire(cachedRemote);
        }
        return cachedRemote;
      }
    });
  }
}
