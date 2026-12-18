const Module = require('module');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

function computeHash(contents) {
  return crypto
    .createHash('sha1')
    .update(contents, 'utf8')
    .digest('hex');
}

function createStats() {
  return {
    // Populated in both modes.
    modules: 0,
    // Time spent inside `Module.prototype._compile`, excluding time spent in
    // nested `require` calls. Covers compilation plus the module's top-level
    // execution, so it's comparable whether or not the cache is installed.
    selfMs: 0,
    blobStoreLoadMs: 0,

    // Populated only when the cache is installed.
    hits: 0,
    misses: 0,
    rejections: 0,
    hashMs: 0,
    hitCompileMs: 0,
    missCompileMs: 0,
    createCachedDataMs: 0
  };
}

class NativeCompileCache {
  constructor() {
    this.cacheStore = null;
    this.previousModuleCompile = null;
    this.enabled = false;
    this.stats = createStats();
    this.childMs = 0;
  }

  setCacheStore(store) {
    this.cacheStore = store;
  }

  setV8Version(v8Version) {
    this.v8Version = v8Version.toString();
  }

  install() {
    this.enabled = true;
    this.savePreviousModuleCompile();
    this.overrideModuleCompile();
  }

  // Leaves Node's own compilation in place, but measures it the same way that
  // `install` does so that the two modes can be compared.
  installTimingOnly() {
    this.enabled = false;
    this.savePreviousModuleCompile();
    Module.prototype._compile = this.withSelfTiming(this.previousModuleCompile);
  }

  // Wraps a `_compile` implementation so that it records its own exclusive
  // time — i.e., not counting the time spent compiling any modules it
  // `require`s during its top-level execution.
  withSelfTiming(compile) {
    let self = this;
    return function(content, filename) {
      let start = performance.now();
      let outerChildMs = self.childMs;
      self.childMs = 0;
      try {
        return compile.call(this, content, filename);
      } finally {
        let total = performance.now() - start;
        self.stats.modules++;
        self.stats.selfMs += total - self.childMs;
        self.childMs = outerChildMs + total;
      }
    };
  }

  getStats() {
    return { enabled: this.enabled, ...this.stats };
  }

  getSummary() {
    let s = this.stats;
    let ms = n => `${n.toFixed(1)}ms`;
    let parts = [
      `[NativeCompileCache] ${this.enabled ? 'enabled' : 'disabled'}`,
      `${s.modules} modules, self time ${ms(s.selfMs)}`
    ];
    if (this.enabled) {
      parts.push(
        `blob store load ${ms(s.blobStoreLoadMs)}`,
        `hits ${s.hits}, misses ${s.misses}, rejections ${s.rejections}`,
        `hashing ${ms(s.hashMs)}`,
        `compile on hit ${ms(s.hitCompileMs)}`,
        `compile on miss ${ms(s.missCompileMs)}`,
        `createCachedData ${ms(s.createCachedDataMs)}`
      );
    }
    return parts.join('; ');
  }

  uninstall() {
    this.restorePreviousModuleCompile();
  }

  savePreviousModuleCompile() {
    this.previousModuleCompile = Module.prototype._compile;
  }

  runInThisContext(code, filename) {
    let start = performance.now();
    const script = new vm.Script(code, filename);
    let compiled = performance.now();
    const cachedData = script.createCachedData();
    this.stats.missCompileMs += compiled - start;
    this.stats.createCachedDataMs += performance.now() - compiled;
    return {
      result: script.runInThisContext(),
      cacheBuffer: typeof cachedData !== 'undefined' ? cachedData : null
    };
  }

  runInThisContextCached(code, filename, cachedData) {
    let start = performance.now();
    const script = new vm.Script(code, { filename, cachedData });
    this.stats.hitCompileMs += performance.now() - start;
    return {
      result: script.runInThisContext(),
      wasRejected: script.cachedDataRejected
    };
  }

  overrideModuleCompile() {
    let self = this;
    // Here we override Node's module.js
    // (https://github.com/atom/node/blob/atom/lib/module.js#L378), changing
    // only the bits that affect compilation in order to use the cached one.
    let cachedCompile = function(content, filename) {
      let moduleSelf = this;
      // remove shebang
      content = content.replace(/^#!.*/, '');
      function require(path) {
        return moduleSelf.require(path);
      }
      require.resolve = function(request) {
        return Module._resolveFilename(request, moduleSelf);
      };
      require.main = process.mainModule;

      // Enable support to add extra extension types
      require.extensions = Module._extensions;
      require.cache = Module._cache;

      let dirname = path.dirname(filename);

      // create wrapper function
      let wrapper = Module.wrap(content);

      let hashStart = performance.now();
      let cacheKey = computeHash(wrapper + self.v8Version);
      self.stats.hashMs += performance.now() - hashStart;
      let compiledWrapper = null;
      if (self.cacheStore.has(cacheKey)) {
        self.stats.hits++;
        let buffer = self.cacheStore.get(cacheKey);
        let compilationResult = self.runInThisContextCached(
          wrapper,
          filename,
          buffer
        );
        compiledWrapper = compilationResult.result;
        if (compilationResult.wasRejected) {
          self.stats.rejections++;
          self.cacheStore.delete(cacheKey);
        }
      } else {
        self.stats.misses++;
        let compilationResult;
        try {
          compilationResult = self.runInThisContext(wrapper, filename);
        } catch (err) {
          console.error(`Error running script ${filename}`);
          throw err;
        }
        if (compilationResult.cacheBuffer) {
          self.cacheStore.set(cacheKey, compilationResult.cacheBuffer);
        }
        compiledWrapper = compilationResult.result;
      }

      let args = [
        moduleSelf.exports,
        require,
        moduleSelf,
        filename,
        dirname,
        process,
        global,
        Buffer
      ];
      return compiledWrapper.apply(moduleSelf.exports, args);
    };
    Module.prototype._compile = this.withSelfTiming(cachedCompile);
  }

  restorePreviousModuleCompile() {
    Module.prototype._compile = this.previousModuleCompile;
  }
}

module.exports = new NativeCompileCache();
