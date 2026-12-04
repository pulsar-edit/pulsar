const electron = require('electron');
const Grim = require('grim');

// Mirrors Babel's `_interopRequireWildcard`, which is what
// `import * as electron from 'electron'` compiles to in many bundled
// packages (e.g., `markdown-preview-plus`). Only enumerable own properties
// are copied; accessors are copied as descriptors rather than invoked.
function wildcardCopy(obj) {
  const ns = {};
  for (const key in obj) {
    if (key === 'default' || !Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc && (desc.get || desc.set)) {
      Object.defineProperty(ns, key, desc);
    } else {
      ns[key] = obj[key];
    }
  }
  return ns;
}

// The `remote` specs target the shim's getter; they don't apply if Electron
// supplies `remote` natively.
function hasShimGetter() {
  let desc = Object.getOwnPropertyDescriptor(electron, 'remote');
  return typeof desc?.get === 'function';
}

describe('electron shims', () => {
  beforeEach(() => Grim.clearDeprecations());
  afterEach(() => Grim.clearDeprecations());

  describe('electron.remote', () => {
    it('is enumerable', () => {
      if (!hasShimGetter()) return;
      expect(Object.keys(electron)).toContain('remote');
    });

    it('is visible to wildcard imports', () => {
      if (!hasShimGetter()) return;
      const ns = wildcardCopy(electron);
      expect(ns.remote).toBeDefined();
      expect(ns.remote.clipboard).toBeDefined();
    });

    it('does not trigger a deprecation until it is read', () => {
      if (!hasShimGetter()) return;
      const ns = wildcardCopy(electron);
      expect(Grim.getDeprecations().length).toBe(0);
      ns.remote;
      expect(Grim.getDeprecations().length).toBeGreaterThan(0);
    });

    it('logs a deprecation when accessed', () => {
      if (!hasShimGetter()) return;
      electron.remote;
      expect(Grim.getDeprecations().length).toBeGreaterThan(0);
    });

    it('returns the same object with a singly-wrapped `require`', () => {
      if (!hasShimGetter()) return;
      const first = electron.remote;
      const req = first.require;
      expect(electron.remote).toBe(first);
      expect(electron.remote.require).toBe(req);
    });
  });

  describe('electron._remotePatched', () => {
    it('is true but not enumerable', () => {
      expect(electron._remotePatched).toBe(true);
      expect(Object.keys(electron)).not.toContain('_remotePatched');
    });
  });
});
