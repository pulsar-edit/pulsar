const fs = require('fs');
const path = require('path');
const Grim = require('grim');
const dedent = require('dedent');
const { Language, Parser, Query } = require('./web-tree-sitter');
const { CompositeDisposable, Disposable, Emitter } = require('event-kit');
const { File } = require('@pulsar-edit/pathwatcher');
const { normalizeDelimiters } = require('./comment-utils.js');

const TREE_SITTER_MODULE = {
  // This call to `readFileSync` is roughly equivalent to what Emscripten was
  // doing before. We do it here so that we don't have to rely on Emscripten's
  // platform detection; Electron should be treated like Node, but it ends up
  // being treated like a browser.
  wasmBinary: fs.readFileSync(
    path.join(__dirname, '..', 'vendor', 'web-tree-sitter', 'web-tree-sitter.wasm')
  )
};

const parserInitPromise = Parser.init(TREE_SITTER_MODULE);

function isPosition(obj) {
  return ('row' in obj && 'column' in obj);
}

const ZERO_POINT = Object.freeze({ row: 0, column: 0 });

const QUERY_CAPTURES_DEPRECATION_EXPLANATION = dedent`\
  The \`captures\` method available on Tree-sitter query objects uses a new
  function signature; the old signature is deprecated. The new signature is
  \`(node, options)\`. If you want to limit a query to a specific range,
  specify \`startPosition\` and \`endPosition\` properties within \`options\`.
`;

// When `web-tree-sitter` harmonized its API with that of `node-tree-sitter`,
// some function signatures changed. The most impactful one for us is probably
// `Query#captures`, since two crucial positional arguments were moved into a
// trailing options argument.
//
// We've changed all of our usages, but it's possible some community packages
// won't have been able to update yet. We should emit a deprecation message in
// those cases and restructure the arguments on the fly.
function wrapQueryCaptures(QueryPrototype) {
  let originalCaptures = QueryPrototype.captures;
  // We put `node` into its own argument so that this new function’s `length`
  // property matches that of the old function. (Both are inaccurate, but they
  // should nonetheless agree.)
  QueryPrototype.captures = function captures(node, ...args) {
    // When do we think a consumer is using the old signature?
    if (
      // If there are too many arguments and either the second or third
      // argument looks like a position…
      args.length >= 2 && (isPosition(args[0]) || isPosition(args[1])) ||
      // …or if the second argument looks like a position instead of an options
      // object.
      isPosition(args[0])
    ) {
      Grim.deprecate(QUERY_CAPTURES_DEPRECATION_EXPLANATION);
      let startPosition = isPosition(args[0]) ? args[0] : ZERO_POINT;
      let endPosition = isPosition(args[1]) ? args[1] : args[0];
      let originalOptions = args[2] ?? {};
      let newOptions = {
        ...originalOptions,
        startPosition,
        endPosition
      };
      return originalCaptures.call(this, node, newOptions);
    } else {
      return originalCaptures.call(this, node, ...args);
    }
  };
}

wrapQueryCaptures(Query.prototype);

// Extended: This class holds an instance of a Tree-sitter grammar.
class WASMTreeSitterGrammar {

  // Cache each `Language` instance at its own path.
  static LANGUAGE_CACHE = new Map();

  static async loadLanguage(grammarPath) {
    // We should load each language a maximum of once.
    //
    // This cache makes certain trade-offs. Without it, two different grammars
    // within the same package can point to the same WASM file and each have
    // its own distinct “copy” of the language. Using the cache avoids this
    // waste, but makes it unsafe for us to assume we can delete a language
    // from this cache if its grammar is deactivated.
    //
    // So that's the main downside: out of an abundance of caution, we don't
    // ever prune this cache, even if the grammar that originally loaded a
    // language is deactivated. But deactivation of a grammar after
    // instantiation is an uncommon occurrence outside of the test suite, so we
    // can live with this for now.
    if (this.LANGUAGE_CACHE.has(grammarPath)) {
      return this.LANGUAGE_CACHE.get(grammarPath);
    }
    let language = await Language.load(
      upgradeLegacyDylinkSection(await fs.promises.readFile(grammarPath))
    );
    this.LANGUAGE_CACHE.set(grammarPath, language);
    return language;
  }

  constructor(registry, grammarPath, params) {
    this.registry = registry;
    this.name = params.name;
    this.type = 'modern-tree-sitter';
    this.scopeName = params.scopeName;

    this.contentRegex = buildRegex(params.contentRegex);
    this.firstLineRegex = buildRegex(params.firstLineRegex);
    this.injectionRegex = buildRegex(
      params.injectionRegex || params.injectionRegExp
    );
    this.injectionPointsByType = {};

    this.grammarFilePath = grammarPath;
    this.queryPaths = params.treeSitter;
    this.languageSegment = params.treeSitter?.languageSegment ?? null;
    const dirName = path.dirname(grammarPath);

    this.emitter = new Emitter;
    this.subscriptions = new CompositeDisposable;

    this.queryCache = new Map();
    this.promisesForQueryFiles = new Map();
    this.promisesForQueries = new Map();

    this.treeSitterGrammarPath = path.join(dirName, params.treeSitter.grammar);
    this.fileTypes = params.fileTypes || [];

    this.nextScopeId = 256 + 1;
    this.classNamesById = new Map();
    this.scopeNamesById = new Map();
    this.idsByScope = Object.create(null);

    this.commentStrings = {
      commentStartString: params.comments && params.comments.start,
      commentEndString: params.comments && params.comments.end
    };

    this.commentMetadata = params.comments;

    this.shouldObserveQueryFiles = atom.inDevMode() && !atom.inSpecMode();
    this.getLanguage();

    // A single query built from all injection points; see
    // `getInjectionsQuery`. Rebuilt lazily whenever injection points change.
    this._injectionsQuery = null;
    this._injectionPointsByCaptureName = null;
    this._injectionsQueryDirty = true;

    for (const injectionPoint of params.injectionPoints ?? []) {
      this.addInjectionPoint(injectionPoint);
    }
  }

  // Though _text is unused here, some packages (eg semanticolor) use it to
  // customize scopes on the fly.
  idForScope(scopeName, _text) {
    if (!scopeName) { return undefined; }
    let id = this.idsByScope[scopeName];
    if (!id) {
      id = this.nextScopeId += 2;
      const className = scopeName
        .split('.')
        .map(s => `syntax--${s}`)
        .join(' ');
      this.idsByScope[scopeName] = id;
      this.classNamesById.set(id, className);
      this.scopeNamesById.set(id, scopeName);
    }
    return id;
  }

  // Extended: Retrieve all known comment delimiters for this grammar.
  //
  // Some grammars may have different delimiters for different parts of a file
  // (such as JSX within JavaScript). In these cases, you might want to call
  // {TextEditor::getCommentDelimitersForBufferPosition} with a `{Point}` in the
  // buffer.
  //
  // Returns an {Object} with the following properties:
  //
  // * `line`: If present, a {String} representing a line comment delimiter.
  //   (If `undefined`, there is no known line comment delimiter for the given
  //   buffer position.)
  // * `block`: If present, a two-item {Array} containing {String}s
  //   representing the starting and ending block comment delimiters. (If
  //   `undefined`, there are no known block comment delimiters for the given
  //   buffer position.)
  //
  getCommentDelimiters() {
    // Prefer the config system. It's a better place for this data to live.
    let commentDelimiters = atom.config.get(
      'editor.commentDelimiters',
      { scope: [this.scopeName] }
    );
    if (commentDelimiters) return commentDelimiters;

    // Failing that, try to extract useful information from this metadata.
    if (this.commentMetadata) {
      return normalizeDelimiters(this.commentMetadata);
    }

    // If even that doesn't exist, we can fall back onto the older config
    // settings.
    let start = atom.config.get('editor.commentStart', { scope: [this.scope] });
    let end = atom.config.get('editor.commentEnd', { scope: [this.scope] });

    return normalizeDelimiters({ start, end });
  }

  classNameForScopeId(id) {
    return this.classNamesById.get(id);
  }

  scopeNameForScopeId(id) {
    return this.scopeNamesById.get(id);
  }

  // Extended: Retrieves the Tree-sitter `Language` instance associated with
  // this grammar _if_ it has already been loaded.
  //
  // Language instances cannot be retrieved synchrously, so this will return
  // `undefined` if the instance has not yet been loaded. In that case, going
  // async will be unavoidable, and you’ll need to call {::getLanguage}.
  getLanguageSync() {
    return this._language;
  }

  // Extended: Retrieves the Tree-sitter language instance associated with this
  // grammar.
  //
  // Returns a {Promise} that will resolve with a Tree-sitter `Language`
  // instance. Once it resolves, the grammar is ready to perform parsing and to
  // execute query captures.
  async getLanguage() {
    await parserInitPromise;
    if (!this._language) {
      try {
        this._language = await WASMTreeSitterGrammar.loadLanguage(this.treeSitterGrammarPath);
      } catch (err) {
        console.error(`Error loading grammar for ${this.scopeName}; original error follows`);
        console.error(err);
        throw err;
      }
    }

    if (!this._queryFilesLoaded) {
      await this.loadQueryFiles(this.grammarFilePath, this.queryPaths);
    }
    return this._language;
  }

  async loadQueryFiles(grammarPath, queryPaths) {
    if (this._loadQueryFilesPromise) {
      return this._loadQueryFilesPromise;
    }

    this._loadQueryFilesPromise = new Promise((resolve) => {
      let promises = [];
      let dirName = path.dirname(grammarPath);

      for (let [key, name] of Object.entries(queryPaths)) {
        if (!key.endsWith('Query')) { continue; }

        // Every `fooQuery` path can contain either a single file name or an
        // array of file names. If the latter, each is concatenated together in
        // order.
        let paths = Array.isArray(name) ? name : [name];
        let filePaths = paths.map(p => path.join(dirName, p));

        promises.push(this.loadQueryFile(filePaths, key));

        if (this.shouldObserveQueryFiles && !this._queryFilesLoaded) {
          this.observeQueryFile(filePaths, key);
        }
      }
      return Promise.all(promises).then(() => resolve());
    }).then(() => {
      this._queryFilesLoaded = true;
      this._loadQueryFilesPromise = null;
      this.emitter.emit('did-load-query-files', this);
    });

    return this._loadQueryFilesPromise;
  }

  loadQueryFile(paths, queryType) {
    let key = `${paths.join(',')}/${queryType}`;

    let existingPromise = this.promisesForQueryFiles.get(key);
    if (existingPromise) { return existingPromise; }

    let readFilePromises = paths.map(path => {
      return fs.promises.readFile(path, 'utf-8').then((contents) => {
        return { contents, path };
      });
    });

    let promise = Promise.all(readFilePromises).then((allResults) => {
      let output = "";
      for (let result of allResults) {
        let { contents, path } = result;
        if (contents === "") {
          // An empty file should still count as “present” when assessing whether
          // a grammar has a particular query. So we'll set the contents to a
          // comment instead.
          contents = '; (empty)';
        }
        if (contents.includes('._LANG_')) {
          // The `_LANG_` token indicates places where the last segment of a
          // scope name will vary based on which grammar includes it. It
          // assumes that the grammar author will define a segment (like
          // `ts.tsx`) under the `treeSitter.languageSegment` setting in the
          // grammar file.
          if (this.languageSegment) {
            contents = contents.replace(/\._LANG_/g, `.${this.languageSegment}`);
          } else {
            console.warn(`Warning: query file at ${path} includes _LANG_ tokens, but grammar does not specify a "treeSitter.languageSegment" setting.`);
          }
        }
        output += `\n${contents}`;
      }
      if (this[queryType] !== output) {
        this[queryType] = output;
        this.queryCache.delete(queryType);
      }
    }).finally(() => {
      this.promisesForQueryFiles.delete(key);
    });

    this.promisesForQueryFiles.set(key, promise);
    return promise;
  }

  getQuerySync(queryType) {
    let language = this.getLanguageSync();
    if (!language) { return null; }
    let query = this.queryCache.get(queryType);
    if (!query) {
      query = new Query(language, this[queryType]);
      this.queryCache.set(queryType, query);
    }
    return query;
  }

  // Extended: Given a kind of query, retrieves a Tree-sitter `Query` object
  // in async fashion.
  //
  // * `queryType` A {String} describing the query type: typically one of
  //     `highlightsQuery`, `foldsQuery`, `tagsQuery`, or `indentsQuery`,
  //     but could be any other custom type.
  //
  // Returns a {Promise} that resolves to a Tree-sitter `Query` object.
  getQuery(queryType) {
    // Async, but designed so that multiple near-simultaneous calls to
    // `getQuery` from multiple buffers will not cause multiple calls to
    // `language.query`, since it's a major bottleneck. Instead they all
    // receive the same unsettled promise.
    // let inDevMode = atom.inDevMode();
    let query = this.queryCache.get(queryType);
    if (query) { return Promise.resolve(query); }

    let promise = this.promisesForQueries.get(queryType);
    if (promise) { return promise; }

    promise = new Promise((resolve, reject) => {
      this.getLanguage().then((language) => {
        // let timeTag = `${this.scopeName} ${queryType} load time`;
        try {
          // if (inDevMode) { console.time(timeTag); }
          query = new Query(language, this[queryType]);

          // if (inDevMode) { console.timeEnd(timeTag); }
          this.queryCache.set(queryType, query);
          resolve(query);
        } catch (error) {
          // if (inDevMode) { console.timeEnd(timeTag); }
          reject(error);
        }
      });
    }).finally(() => {
      this.promisesForQueries.delete(queryType);
    });

    this.promisesForQueries.set(queryType, promise);
    return promise;
  }

  // Extended: Creates an arbitrary query from this grammar. Package authors
  // and end users can use queries for whatever purposes they like.
  //
  // * `queryContents` A {String} representing the entire contents of a query
  //     file. Can contain any number of queries.
  //
  // Returns a {Promise} that will resolve to a Tree-sitter `Query` object.
  async createQuery(queryContents) {
    let language = await this.getLanguage();
    return new Query(language, queryContents);
  }

  // Extended: Creates an arbitrary query from this grammar. Package authors
  // and end users can use queries for whatever purposes they like.
  //
  // Synchronous; use only when you can be certain that the tree-sitter
  // language has already loaded.
  //
  // * `queryContents` A {String} representing the entire contents of a query
  //     file. Can contain any number of queries.
  //
  // Returns a Tree-sitter `Query` object.
  createQuerySync(queryContents) {
    if (!this._language) {
      throw new Error(`Language not loaded!`);
    }
    return new Query(this._language, queryContents);
  }

  // Used by the specs to override a particular query for testing.
  async setQueryForTest(queryType, contents) {
    await this.getLanguage();
    this.queryCache.delete(queryType);
    this[queryType] = contents;
    let query = await this.getQuery(queryType);
    this.emitter.emit('did-change-query', { filePath: '', queryType });
    return query;
  }

  // Observe a particular query file on disk so that it can immediately be
  // re-applied when it changes. Occurs only in dev mode.
  observeQueryFile(filePaths, queryType) {
    for (let filePath of filePaths) {
      let watcher = new File(filePath);
      this.subscriptions.add(watcher.onDidChange(() => {
        let existingQuery = this[queryType];
        // When any one of the file paths changes, we have to re-concatenate
        // the whole set.
        this.loadQueryFile(filePaths, queryType).then(async () => {
          // Sanity-check the language for errors before we let the buffers know
          // about this change.
          try {
            await this.getQuery(queryType);
          } catch (error) {
            atom.beep();
            console.error(`Error parsing query file: ${queryType}`);
            console.error(error);
            this[queryType] = existingQuery;
            this.queryCache.delete(queryType);
            return;
          }
          this.emitter.emit('did-change-query', { filePath, queryType });
        });
      }));
    }
  }

  // Extended: Calls `callback` when any of this grammar's queries change.
  //
  // A grammar's queries typically will not change after initial load. When
  // they do, it may mean:
  //
  // - The user is editing query files in dev mode; Pulsar will automatically
  //   reload queries in dev mode after changes.
  // - A community package is altering a query file via an API like
  //   {::setQueryForTest}.
  //
  // * `callback` {Function}
  //   * `data` {Object}
  //     * `filePath` {String} The path to the query file on disk.
  //     * `queryType` {String} The type of query file, as denoted by its
  //         configuration key in the grammar file. Usually one of
  //         `highlightsQuery`, `indentsQuery`, `foldsQuery`, or `tagsQuery`.
  onDidChangeQuery(callback) {
    return this.emitter.on('did-change-query', callback);
  }

  // Extended: Calls `callback` when any of this grammar's queries change.
  //
  // Alias of {::onDidChangeQuery}.
  onDidChangeQueryFile(callback) {
    return this.onDidChangeQuery(callback);
  }

  // Extended: Calls `callback` when this grammar first loads its query files.
  //
  // Since a grammar may not load immedately on startup, this method makes it
  // easier to hook into the query life cycle in order to modify or augment a
  // grammar's default queries.
  //
  // * callback A function with the following argument:
  //   * grammar The {WASMTreeSitterGrammar} whose queries have loaded.
  onDidLoadQueryFiles(callback) {
    return this.emitter.on('did-load-query-files', callback);
  }

  // Extended: Calls `callback` when an injection point is added to this
  // grammar.
  //
  // * callback A function with the following argument:
  //   * injectionPoint The injection point added to the grammar. See
  //     {WASMTreeSitterGrammar::addInjectionPoint}.
  onDidAddInjectionPoint(callback) {
    return this.emitter.on('did-add-injection-point', callback);
  }

  // Extended: Calls `callback` when an injection point is removed from this
  // grammar.
  //
  // * callback A function with the following argument:
  //   * injectionPoint The injection point removed from this grammar. See
  //     {WASMTreeSitterGrammar::addInjectionPoint}.
  onDidRemoveInjectionPoint(callback) {
    return this.emitter.on('did-remove-injection-point', callback);
  }

  activate() {
    this.registration = this.registry.addGrammar(this);
  }

  deactivate() {
    this.registration?.dispose();
    this.subscriptions?.dispose();
    // A new `Query` object gets instantiated for each kind of query every time
    // a grammar activates. Make sure they're cleaned up upon deactivation;
    // they're WASM object and will not automatically get GC’d.
    for (let value of this.queryCache.values()) {
      value.delete();
    }
    this.queryCache.clear();
    this._injectionsQuery?.delete();
    this._injectionsQuery = null;
    this._injectionPointsByCaptureName = null;
    this._injectionsQueryDirty = true;
    this._language = null;
  }

  // Extended: Define a set of rules for when this grammar should delegate to a
  // different grammar for certain regions of a buffer. Examples:
  //
  // * embedding one language inside another (e.g., JavaScript in HTML)
  // * tokenizing certain structures with greater detail (e.g., regular
  //   expressions in most languages)
  // * highlighting non-standard augmentations to a language (e.g., JSDoc
  //   comments in JavaScript)
  //
  // This differs from TextMate-style injections, which operate at the scope
  // level and are currently incompatible with Tree-sitter grammars.
  //
  // You should typically not call this method directly; instead, call
  // {GrammarRegistry::addInjectionPoint} and pass a given grammar’s root
  // language scope as the first argument.
  //
  // NOTE: Packages will call {::addInjectionPoint} with a given scope name,
  // and that call will be delegated to any Tree-sitter grammars that match
  // that scope name, whether they're legacy Tree-sitter or modern Tree-sitter.
  // But modern Tree-sitter grammars cannot be injected into legacy Tree-sitter
  // grammars, and vice versa.
  //
  // * `options` The options for the injection point:
  //   * `type` A {String} describing type of node to inject into.
  //   * `language` A {Function} that should return a string describing the
  //     language that should inject into this area. The string should be a
  //     short, unambiguous description of the language; it will be tested
  //     against other grammars’ `injectionRegex` properties. Receives one
  //     parameter:
  //     * `node` A Tree-sitter node.
  //   * `content` A {Function} that should return the node (or nodes) that
  //     will actually be injected into. Usually this will be the same node
  //     that was given, but could also be a specific child or descendant of
  //     that node.
  //   * `includeChildren` (optional) {Boolean} controlling whether the
  //     injection range should include the ranges of the content node’s
  //     children. Defaults to `false`, meaning that the range of each of this
  //     node's children will be "subtracted" from the injection range, and the
  //     remainder will be parsed as if those ranges of the buffer do not
  //     exist.
  //   * `includeAdjacentWhitespace` (optional) {Boolean} controlling whether
  //     the injection range should include whitespace that occurs between
  //     content nodes. Defaults to `false`. When `true`, if two injection
  //     ranges are separated from one another by only whitespace, that
  //     whitespace will be added to the injection range, and the ranges will
  //     be consolidated.
  //   * `newlinesBetween` (optional) {Boolean} controlling whether the
  //     injection range should include any newline characters that may exist
  //     in between injection ranges. Defaults to `false`. Grammars like ERB
  //     and EJS need this so that they do not interpret two different
  //     embedded code sections on different lines as occurring on the same
  //     line.
  //   * `coverShallowerScopes` (optional) {Boolean} controlling whether the
  //     injection should prevent the parent grammar (and any of its
  //     ancestors) from applying scope boundaries within its injection
  //     range(s). Defalts to `false`.
  //   * `languageScope` (optional) A value that determines what scope, if
  //     any, is added to the injection as its “base” scope name. Can be a
  //     {String}, {null}, or a {Function} that returns either of these values.
  //     The base language scope that should be used by this injection.
  //     Defaults to the grammar's own `scopeName` property. Set this to a
  //     string to override the default scope name, or `null` to omit a base
  //     scope name altogether. Set this to a function if the scope name to be
  //     applied varies based on the grammar; the function will be called with
  //     a grammar instance as its only argument.
  //   * `query` (optional) A {String} containing a Tree-sitter query pattern
  //     that narrows down which nodes are considered for this injection. The
  //     pattern must capture the candidate node as `@injection`; that node is
  //     what gets passed to `language` and `content`. Other captures may be
  //     used for predicates. Only built-in predicates (`#eq?`, `#match?`,
  //     `#any-of?`, and their negations) are supported. This is strongly
  //     recommended if your `language` or `content` callback does further
  //     winnowing; it's much faster to do that work on the native side when it
  //     can be expressed as a Tree-sitter query. If the query is invalid, a
  //     warning is logged and `type` is used instead.
  //
  addInjectionPoint(injectionPoint) {
    let { type } = injectionPoint;
    let injectionPoints = this.injectionPointsByType[type];
    if (!injectionPoints) {
      injectionPoints = this.injectionPointsByType[type] = [];
    }
    injectionPoints.push(injectionPoint);
    this._injectionsQueryDirty = true;
    this.emitter.emit('did-add-injection-point', injectionPoint);
  }

  removeInjectionPoint(injectionPoint) {
    const injectionPoints = this.injectionPointsByType[injectionPoint.type];
    if (injectionPoints) {
      const index = injectionPoints.indexOf(injectionPoint);
      if (index !== -1) injectionPoints.splice(index, 1);
      if (injectionPoints.length === 0) {
        delete this.injectionPointsByType[injectionPoint.type];
      }
    }
    this._injectionsQueryDirty = true;
    this.emitter.emit('did-remove-injection-point', injectionPoint);
  }

  getInjectionsQuery() {
    if (!this._injectionsQueryDirty) return this._injectionsQuery;

    // Can't build anything until the language loads. Stay dirty so we try
    // again next time.
    let language = this._language;
    if (!language) return null;

    this._injectionsQuery?.delete();
    this._injectionsQuery = null;
    this._injectionPointsByCaptureName = null;

    try {
      let points = Object.values(this.injectionPointsByType).flat();
      if (points.some(point => point.query)) {
        let patterns = [];
        let pointsByName = new Map();
        for (let [n, point] of points.entries()) {
          let name = `injection.${n}`;
          let pattern = null;
          if (point.query) {
            pattern = this._patternForInjectionQuery(point, name, language);
          }
          // Either there was no `query`, or it was invalid; fall back to type.
          pattern ??= this._patternForInjectionType(point.type, name, language);
          if (!pattern) continue;
          patterns.push(pattern);
          pointsByName.set(name, point);
        }
        this._injectionsQuery = new Query(language, patterns.join('\n'));
        this._injectionPointsByCaptureName = pointsByName;
      }
    } catch (err) {
      // Fall back to `descendantsOfType` until injection points change again,
      // rather than retrying (and failing) on every call.
      console.error(`Failed to build injections query for ${this.scopeName}:`, err);
      this._injectionsQuery = null;
      this._injectionPointsByCaptureName = null;
    }

    this._injectionsQueryDirty = false;
    return this._injectionsQuery;
  }

  getInjectionPointForCaptureName(name) {
    return this._injectionPointsByCaptureName?.get(name) ?? null;
  }

  _patternForInjectionQuery(point, name, language) {
    if (!/@injection\b/.test(point.query)) {
      console.warn(`Injection point query for ${this.scopeName} must contain an @injection capture; falling back to type "${point.type}".`);
      return null;
    }
    let pattern = point.query.replace(/@injection\b/g, `@${name}`);
    try {
      // Compile alone first so one bad pattern can't break the whole query.
      new Query(language, pattern).delete();
      return pattern;
    } catch (err) {
      console.warn(`Invalid injection point query for ${this.scopeName}; falling back to type "${point.type}":`, err);
      return null;
    }
  }

  // Produces the query equivalent of what `descendantsOfType` would have
  // matched for this type. Returns `null` for types the language doesn't
  // have, which `descendantsOfType` silently ignores.
  _patternForInjectionType(type, name, language) {
    if (language.idForNodeType(type, true)) {
      return `(${type}) @${name}`;
    } else if (language.idForNodeType(type, false)) {
      return `${JSON.stringify(type)} @${name}`;
    }
    return null;
  }

  inspect() {
    return `WASMTreeSitterGrammar {scopeName: ${this.scopeName}}`;
  }

  /*
  Section - Backward compatibility shims
  */
  /* eslint-disable no-unused-vars */
  onDidUpdate(_callback) {
    return new Disposable(() => {});
  }

  tokenizeLines(text, _compatibilityMode = true) {
    return text.split('\n').map(line => this.tokenizeLine(line, null, false));
  }

  tokenizeLine(line, _ruleStack, _firstLine) {
    // We can't tokenize arbitrary content in isolation. Return as much as we
    // can; that way code that assumes it's working with a TextMate grammar at
    // least won't break.
    return {
      line,
      tags: [],
      tokens: [],
      ruleStack: []
    };
  }
  /* eslint-enable no-unused-vars */
}

WASMTreeSitterGrammar.TREE_SITTER_MODULE = TREE_SITTER_MODULE;

module.exports = WASMTreeSitterGrammar;

function buildRegex(value) {
  // Allow multiple alternatives to be specified via an array, for
  // readability of the grammar file
  if (Array.isArray(value)) value = value.map(_ => `(${_})`).join('|');
  if (typeof value === 'string') return new RegExp(value);
  return null;
}

// Grammars built with older Emscripten use a legacy `dylink` custom section
// that newer Emscripten loaders refuse. Rewrite it as an equivalent `dylink.0`
// section so these grammars keep working without needing to be rebuilt.
function upgradeLegacyDylinkSection(buffer) {
  // The dylink section must be the first section, right after the 8-byte
  // header, and is a custom section (id 0).
  if (buffer[8] !== 0) return buffer;
  let offset = 9;
  const readLEB = () => {
    let result = 0, shift = 0, byte;
    do {
      byte = buffer[offset++];
      result |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    return result >>> 0;
  };
  const encodeLEB = (n) => {
    const out = [];
    do {
      let byte = n & 0x7f;
      n >>>= 7;
      if (n) byte |= 0x80;
      out.push(byte);
    } while (n);
    return Buffer.from(out);
  };

  const sectionSize = readLEB();
  const sectionEnd = offset + sectionSize;
  const nameLength = readLEB();
  const name = buffer.toString('latin1', offset, offset + nameLength);
  offset += nameLength;
  if (name !== 'dylink') return buffer;

  // memorySize, memoryAlign, tableSize, tableAlign
  const memInfoStart = offset;
  for (let i = 0; i < 4; i++) readLEB();
  const memInfo = buffer.subarray(memInfoStart, offset);
  // Needed-libraries count plus strings; same encoding in both formats.
  const needed = buffer.subarray(offset, sectionEnd);

  const newName = Buffer.from('dylink.0', 'latin1');
  const content = Buffer.concat([
    encodeLEB(newName.length), newName,
    Buffer.from([1]), encodeLEB(memInfo.length), memInfo,  // WASM_DYLINK_MEM_INFO
    Buffer.from([2]), encodeLEB(needed.length), needed,    // WASM_DYLINK_NEEDED
  ]);

  return Buffer.concat([
    buffer.subarray(0, 8),
    Buffer.from([0]), encodeLEB(content.length), content,
    buffer.subarray(sectionEnd),
  ]);
}
