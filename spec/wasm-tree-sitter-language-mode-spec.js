/* eslint-disable no-template-curly-in-string */

const fs = require('fs');
const path = require('path');
const dedent = require('dedent');
const TextBuffer = require('@pulsar-edit/text-buffer');
const { Point, Range } = TextBuffer;
const CSON = require('season');
const TextEditor = require('../src/text-editor');
const WASMTreeSitterGrammar = require('../src/wasm-tree-sitter-grammar');
const WASMTreeSitterLanguageMode = require('../src/wasm-tree-sitter-language-mode');
const Random = require('random-seed');
const { getRandomBufferRange, buildRandomLines } = require('./helpers/random');

let PATH = path.resolve( path.join(__dirname, '..', 'packages') );
function resolve(modulePath) {
  return require.resolve(`${PATH}/${modulePath}`)
}

// Just for syntax highlighting.
function scm(strings) {
  return strings.join('');
}

const cGrammarPath = resolve('language-c/grammars/modern-tree-sitter-c.cson');
const pythonGrammarPath = resolve(
  'language-python/grammars/modern-tree-sitter-python.cson'
);
const jsGrammarPath = resolve(
  'language-javascript/grammars/modern-tree-sitter-javascript.cson'
);

const jsRegexGrammarPath = resolve(
  'language-javascript/grammars/modern-tree-sitter-regex.cson'
);

const jsdocGrammarPath = resolve(
  'language-javascript/grammars/modern-tree-sitter-jsdoc.cson'
);
const htmlGrammarPath = resolve(
  'language-html/grammars/modern-tree-sitter-html.cson'
);
const ejsGrammarPath = resolve(
  'language-html/grammars/modern-tree-sitter-ejs.cson'
);
const rubyGrammarPath = resolve(
  'language-ruby/grammars/modern-tree-sitter-ruby.cson'
);
const rustGrammarPath = resolve(
  'language-rust-bundled/grammars/modern-tree-sitter-rust.cson'
);

let jsConfig = CSON.readFileSync(jsGrammarPath);
let jsRegexConfig = CSON.readFileSync(jsRegexGrammarPath);
let cConfig = CSON.readFileSync(cGrammarPath);
let rubyConfig = CSON.readFileSync(rubyGrammarPath);
let htmlConfig = CSON.readFileSync(htmlGrammarPath);

// Grammars created by `prepareTSLanguageMode`, disposed of after each spec.
const preparedGrammars = [];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('WASMTreeSitterLanguageMode', () => {
  let editor, buffer, grammar;

  beforeEach(async () => {
    grammar = null;
    editor = await atom.workspace.open('');
    buffer = editor.getBuffer();
    editor.displayLayer.reset({ foldCharacter: '…' });
    atom.config.set('core.useTreeSitterParsers', true);
  });

  afterEach(() => {
    if (grammar) { grammar?.subscriptions?.dispose(); }
    for (let preparedGrammar of preparedGrammars) {
      preparedGrammar.subscriptions?.dispose();
    }
    preparedGrammars.length = 0;
  });

  describe('highlighting', () => {
    it('applies the most specific scope mapping to each node in the syntax tree', async () => {
      buffer.setText('aa.bbb = cc(d.eee());');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (member_expression object: (identifier) @support)

          (call_expression
            function: (identifier) @support)

          (assignment_expression
            left: (member_expression
              property: (property_identifier) @variable))

          ["="] @keyword

          ["." "(" ")" ";"] @punctuation
        `
      });

      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: 'aa', scopes: ['support'] },
          { text: '.',  scopes: ['punctuation'] },
          { text: 'bbb', scopes: ['variable'] },
          { text: ' ', scopes: [] },
          { text: '=', scopes: ['keyword'] },
          { text: ' ', scopes: [] },
          { text: 'cc', scopes: ['support'] },
          { text: '(', scopes: ['punctuation'] },
          { text: 'd', scopes: ['support'] },
          { text: '.', scopes: ['punctuation'] },
          { text: 'eee', scopes: [] },
          { text: '(', scopes: ['punctuation'] },
          { text: ')', scopes: ['punctuation'] },
          { text: ')', scopes: ['punctuation'] },
          { text: ';', scopes: ['punctuation'] }
        ]
      ]);
    });

    it('can start or end multiple scopes at the same position', async () => {
      buffer.setText('a = bb.ccc();');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (member_expression object: (identifier) @support)

          (call_expression
            function: (identifier) @call)

          (call_expression
            function: (member_expression
              property: (property_identifier) @call))

          (assignment_expression left: (identifier) @variable)
          (assignment_expression
            left: (member_expression
              property: (property_identifier) @variable))

          (member_expression object: (identifier) @object
            property: (_) @member)

          "(" @open-paren
          ")" @close-paren
        `
      });
      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: 'a', scopes: ['variable'] },
          { text: ' = ', scopes: [] },
          { text: 'bb', scopes: ['support', 'object'] },
          { text: '.', scopes: [] },
          { text: 'ccc', scopes: ['call', 'member'] },
          { text: '(', scopes: ['open-paren'] },
          { text: ')', scopes: ['close-paren'] },
          { text: ';', scopes: [] }
        ]
      ]);
    });

    it('can resume highlighting on a line that starts with whitespace', async () => {
      jasmine.useRealClock();
      grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (member_expression object: (_) @variable)

        (call_expression
          (member_expression property: (_) @function))
      `);

      buffer.setText('a\n  .b();');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      expectTokensToEqual(editor, [
        [{ text: 'a', scopes: ['variable'] }],
        [
          { text: '  ', scopes: ['leading-whitespace'] },
          { text: '.', scopes: [] },
          { text: 'b', scopes: ['function'] },
          { text: '();', scopes: [] }
        ]
      ]);
    });

    it('correctly skips over tokens with zero size', async () => {
      jasmine.useRealClock();
      grammar = new WASMTreeSitterGrammar(atom.grammars, cGrammarPath, cConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (primitive_type) @storage
        (declaration declarator: (identifier) @variable)
        (function_declarator declarator: (identifier) @entity)
      `);
      buffer.setText('int main() {\n  int a\n  int b;\n}');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);
      // editor.displayLayer.getScreenLines(0, Infinity);

      expect(
        languageMode.tree.rootNode
          .descendantForPosition(Point(1, 2), Point(1, 6))
          .toString()
      ).toBe(
        '(declaration type: (primitive_type)' +
          ' declarator: (identifier) (MISSING ";"))'
      );

      languageMode.emitRangeUpdate(buffer.getRange());

      expectTokensToEqual(editor, [
        [
          { text: 'int', scopes: ['storage'] },
          { text: ' ', scopes: [] },
          { text: 'main', scopes: ['entity'] },
          { text: '() {', scopes: [] }
        ],
        [
          { text: '  ', scopes: ['leading-whitespace'] },
          { text: 'int', scopes: ['storage'] },
          { text: ' ', scopes: [] },
          { text: 'a', scopes: ['variable'] }
        ],
        [
          { text: '  ', scopes: ['leading-whitespace'] },
          { text: 'int', scopes: ['storage'] },
          { text: ' ', scopes: [] },
          { text: 'b', scopes: ['variable'] },
          { text: ';', scopes: [] }
        ],
        [{ text: '}', scopes: [] }]
      ]);
    });

    it("updates lines' highlighting when they are affected by distant changes", async () => {
      buffer.setText('a(\nb,\nc\n');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (call_expression (identifier) @function)
          (property_identifier) @member
        `
      });
      await wait(0);

      // missing closing paren
      expectTokensToEqual(editor, [
        [{ text: 'a(', scopes: [] }],
        [{ text: 'b,', scopes: [] }],
        [{ text: 'c', scopes: [] }],
        [{ text: '', scopes: [] }]
      ]);

      buffer.append(')');

      // TODO: Any way around this?
      await languageMode.nextTransaction;

      expectTokensToEqual(editor, [
        [
          { text: 'a', scopes: ['function'] },
          { text: '(', scopes: [] }
        ],
        [{ text: 'b,', scopes: [] }],
        [{ text: 'c', scopes: [] }],
        [{ text: ')', scopes: [] }]
      ]);
    });

    it('updates the range of the current node in the tree when highlight.invalidateOnChange is set', async () => {
      buffer.setText(dedent`\`


        lore


      \``);

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          ((template_string) @lorem
            (#match? @lorem "lorem")
            (#set! highlight.invalidateOnChange true))
          ((template_string) @ipsum
            (#not-match? @ipsum "lorem")
            (#set! highlight.invalidateOnChange true))
        `
      });
      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: '`', scopes: ['ipsum'] },
        ],
        [
          { text: '', scopes: [] }
        ],
        [
          { text: '', scopes: [] }
        ],
        [
          { text: '  ', scopes: ['ipsum', 'leading-whitespace'] },
          { text: 'lore', scopes: ['ipsum'] }
        ],
        [{ text: '', scopes: [] }],
        [{ text: '', scopes: [] }],
        [
          { text: '`', scopes: ['ipsum'] },
        ]
      ]);

      editor.setCursorBufferPosition([3, 6]);
      editor.insertText('m');

      // TODO: Any way around this?
      await languageMode.nextTransaction;
      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: '`', scopes: ['lorem'] },
        ],
        [
          { text: '', scopes: [] }
        ],
        [
          { text: '', scopes: [] }
        ],
        [
          { text: '  ', scopes: ['lorem', 'leading-whitespace'] },
          { text: 'lorem', scopes: ['lorem'] }
        ],
        [{ text: '', scopes: [] }],
        [{ text: '', scopes: [] }],
        [
          { text: '`', scopes: ['lorem'] },
        ]
      ]);
    })

    it('handles edits after tokens that end between CR and LF characters (regression)', async () => {
      buffer.setText(['// abc', '', 'a("b").c'].join('\r\n'));

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (comment) @comment
          (string) @string
          (property_identifier) @property
        `
      });
      await wait(0);

      expectTokensToEqual(editor, [
        [{ text: '// abc', scopes: ['comment'] }],
        [{ text: '', scopes: [] }],
        [
          { text: 'a(', scopes: [] },
          { text: '"b"', scopes: ['string'] },
          { text: ').', scopes: [] },
          { text: 'c', scopes: ['property'] }
        ]
      ]);

      buffer.insert([2, 0], '  ');

      await languageMode.nextTransaction;

      expectTokensToEqual(editor, [
        [{ text: '// abc', scopes: ['comment'] }],
        [{ text: '', scopes: [] }],
        [
          { text: '  ', scopes: ['leading-whitespace'] },
          { text: 'a(', scopes: [] },
          { text: '"b"', scopes: ['string'] },
          { text: ').', scopes: [] },
          { text: 'c', scopes: ['property'] }
        ]
      ]);
    });

    it('handles multi-line nodes with children on different lines (regression)', async () => {
      buffer.setText('`\na${1}\nb${2}\n`;');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (template_string) @string
          ["\${" "}"] @interpolation
        `
      });
      await wait(0);

      expectTokensToEqual(editor, [
        [{ text: '`', scopes: ['string'] }],
        [
          { text: 'a', scopes: ['string'] },
          { text: '${', scopes: ['string', 'interpolation'] },
          { text: '1', scopes: ['string'] },
          { text: '}', scopes: ['string', 'interpolation'] }
        ],
        [
          { text: 'b', scopes: ['string'] },
          { text: '${', scopes: ['string', 'interpolation'] },
          { text: '2', scopes: ['string'] },
          { text: '}', scopes: ['string', 'interpolation'] }
        ],
        [{ text: '`', scopes: ['string'] }, { text: ';', scopes: [] }]
      ]);
    });

    it('handles folds inside of highlighted tokens', async () => {
      buffer.setText(dedent`
        /*
         * Hello
         */

        hello();
      `);

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (comment) @comment
          (call_expression (identifier) @function)
        `
      });
      await wait(0);

      editor.foldBufferRange([[0, 2], [2, 0]]);

      expectTokensToEqual(editor, [
        [
          { text: '/*', scopes: ['comment'] },
          { text: '…', scopes: ['fold-marker'] },
          { text: ' */', scopes: ['comment'] }
        ],
        [{ text: '', scopes: [] }],
        [
          { text: 'hello', scopes: ['function'] },
          { text: '();', scopes: [] }
        ]
      ]);
    });

    it('applies regex match rules when specified', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        ((identifier) @global
          (#match? @global "^(exports|document|window|global)$"))

        ((identifier) @constant
          (#match? @constant "^[A-Z_]+$")
          (#set! capture.final true))

        ((identifier) @constructor
          (#match? @constructor "^[A-Z]"))

        ((identifier) @variable
          (#set! capture.shy true))
      `);
      buffer.setText(`exports.object = Class(SOME_CONSTANT, x)`);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: 'exports', scopes: ['global'] },
          { text: '.object = ', scopes: [] },
          { text: 'Class', scopes: ['constructor'] },
          { text: '(', scopes: [] },
          { text: 'SOME_CONSTANT', scopes: ['constant'] },
          { text: ', ', scopes: [] },
          { text: 'x', scopes: ['variable'] },
          { text: ')', scopes: [] }
        ]
      ]);
    });

    it('handles nodes that start before their first child and end after their last child', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, rubyGrammarPath, rubyConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (bare_string) @string
        (interpolation) @embedded
        ["#{" "}"] @punctuation
      `);

      // The bare string node `bc#{d}ef` has one child: the interpolation, and that child
      // starts later and ends earlier than the bare string.
      buffer.setText('a = %W( bc#{d}ef )');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      expectTokensToEqual(editor, [
        [
          { text: 'a = %W( ', scopes: [] },
          { text: 'bc', scopes: ['string'] },
          { text: '#{', scopes: ['string', 'embedded', 'punctuation'] },
          { text: 'd', scopes: ['string', 'embedded'] },
          { text: '}', scopes: ['string', 'embedded', 'punctuation'] },
          { text: 'ef', scopes: ['string'] },
          { text: ' )', scopes: [] }
        ]
      ]);
    });

    describe('when a highlighting query changes after load', () => {
      it('updates the highlighting to reflect the new content', async () => {
        jasmine.useRealClock();
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await grammar.setQueryForTest('highlightsQuery', scm`
          (identifier) @variable
        `);

        buffer.setText('abc;');

        const languageMode = new WASMTreeSitterLanguageMode({
          buffer,
          grammar
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        await wait(0);

        expectTokensToEqual(editor, [
          [
            { text: 'abc', scopes: ['variable'] },
            { text: ';', scopes: [] }
          ]
        ]);

        // Set up a promise that resolves when highlighting updates after a
        // query change.
        let highlightingDidUpdate = new Promise((resolve) => {
          let disposable = languageMode.onDidChangeHighlighting(
            () => {
              disposable.dispose();
              resolve();
            }
          )
        });

        // Change the highlighting query.
        await grammar.setQueryForTest('highlightsQuery', scm`
          (identifier) @constant
        `);
        await highlightingDidUpdate;

        // The language mode should automatically reload the query.
        expectTokensToEqual(editor, [
          [
            { text: 'abc', scopes: ['constant'] },
            { text: ';', scopes: [] }
          ]
        ]);
      });
    });

    // TODO: Ignoring these specs because web-tree-sitter doesn't seem to do
    // async. We can rehabilitate them if we ever figure it out.
    xdescribe('when the buffer changes during a parse', () => {
      it('immediately parses again when the current parse completes', async () => {
        jasmine.useRealClock();
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await grammar.setQueryForTest('highlightsQuery', `
          (identifier) @variable
        `);

        buffer.setText('abc;');

        const languageMode = new WASMTreeSitterLanguageMode({
          buffer,
          grammar,
          syncTimeoutMicros: 10
        });
        buffer.setLanguageMode(languageMode);
        // await languageMode.ready;
        await nextHighlightingUpdate(languageMode);
        await new Promise(process.nextTick);
        await wait(0);

        expectTokensToEqual(editor, [
          [
            { text: 'abc', scopes: ['variable'] },
            { text: ';', scopes: [] }
          ]
        ]);

        buffer.setTextInRange([[0, 3], [0, 3]], '()');

        expectTokensToEqual(editor, [
          [
            { text: 'abc()', scopes: ['variable'] },
            { text: ';', scopes: [] }
          ]
        ]);

        buffer.setTextInRange([[0, 0], [0, 0]], 'new ');

        expectTokensToEqual(editor, [
          [
            { text: 'new ', scopes: [] },
            { text: 'abc()', scopes: ['variable'] },
            { text: ';', scopes: [] }
          ]
        ]);

        await nextHighlightingUpdate(languageMode);
        // await wait(0);
        // await languageMode.atTransactionEnd();

        expectTokensToEqual(editor, [
          [
            { text: 'new ', scopes: [] },
            { text: 'abc', scopes: ['function'] },
            { text: '();', scopes: [] }
          ]
        ]);

        await nextHighlightingUpdate(languageMode);

        expectTokensToEqual(editor, [
          [
            { text: 'new ', scopes: [] },
            { text: 'abc', scopes: ['constructor'] },
            { text: '();', scopes: [] }
          ]
        ]);
        await languageMode.atTransactionEnd();

        // await wait(2000);
      });
    });

    describe('when changes are small enough to be re-parsed synchronously', () => {
      it('can incorporate multiple consecutive synchronous updates', async () => {
        jasmine.useRealClock();
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await grammar.setQueryForTest('highlightsQuery', `
          (call_expression
            (member_expression
              (property_identifier) @method)
              (#set! capture.final true))

          ((property_identifier) @property
            (#set! capture.final true))

          (call_expression (identifier) @function)
        `);

        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        await wait(0);

        buffer.setText('a');
        expectTokensToEqual(editor, [[{ text: 'a', scopes: [] }]]);

        buffer.append('.');
        expectTokensToEqual(editor, [[{ text: 'a.', scopes: [] }]]);

        buffer.append('b');

        // TODO: The need to defer injection layer highlighting while we load
        // those layers' language modules means that we can't actually do
        // synchronous highlighting in 100% of cases and sometimes have to
        // settle for incredibly-fast-but-technically-async highlighting.
        await languageMode.atTransactionEnd();
        expectTokensToEqual(editor, [
          [{ text: 'a.', scopes: [] }, { text: 'b', scopes: ['property'] }]
        ]);

        buffer.append('()');
        await languageMode.atTransactionEnd();

        expectTokensToEqual(editor, [
          [
            { text: 'a.', scopes: [] },
            { text: 'b', scopes: ['method'] },
            { text: '()', scopes: [] }
          ]
        ]);

        buffer.delete([[0, 1], [0, 2]]);
        await languageMode.atTransactionEnd();
        expectTokensToEqual(editor, [
          [{ text: 'ab', scopes: ['function'] }, { text: '()', scopes: [] }]
        ]);
      });
    });

    describe('injectionPoints and injectionPatterns', () => {
      let jsGrammar, htmlGrammar;

      beforeEach(async () => {
        let tempJsConfig = { ...jsConfig };
        jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, tempJsConfig);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (comment) @comment
          (property_identifier) @property
          (call_expression (identifier) @function)
          (template_string) @string
          (template_substitution
            ["\${" "}"] @interpolation)
        `);

        jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);
        jsGrammar.addInjectionPoint(HTML_INNERHTML_ASSIGNMENT_INJECTION_POINT);
        jsGrammar.addInjectionPoint(JSDOC_INJECTION_POINT);

        let tempHtmlConfig = { ...htmlConfig };
        htmlGrammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, tempHtmlConfig);

        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (document) @html
          (tag_name) @tag
          (attribute_name) @attr
        `);

        htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);
      });

      it('highlights code inside of injection points', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        buffer.setText('node.x = html `\na ${b}<img src="d">\n`;');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });

        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        await new Promise(process.nextTick);

        expectTokensToEqual(editor, [
          [
            { text: 'node.', scopes: [] },
            { text: 'x', scopes: ['property'] },
            { text: ' = ', scopes: [] },
            { text: 'html', scopes: ['function'] },
            { text: ' ', scopes: [] },
            { text: '`', scopes: ['string'] },
            { text: '', scopes: ['string', 'html'] }
          ],
          [
            { text: 'a ', scopes: ['string', 'html'] },
            { text: '${', scopes: ['string', 'html', 'interpolation'] },
            { text: 'b', scopes: ['string', 'html'] },
            { text: '}', scopes: ['string', 'html', 'interpolation'] },
            { text: '<', scopes: ['string', 'html'] },
            { text: 'img', scopes: ['string', 'html', 'tag'] },
            { text: ' ', scopes: ['string', 'html'] },
            { text: 'src', scopes: ['string', 'html', 'attr'] },
            { text: '="d">', scopes: ['string', 'html'] }
          ],
          [{ text: '`', scopes: ['string'] }, { text: ';', scopes: [] }]
        ]);

        const range = buffer.findSync('html');
        buffer.setTextInRange(range, 'xml');
        // await nextHighlightingUpdate(languageMode);
        await new Promise(process.nextTick);

        expectTokensToEqual(editor, [
          [
            { text: 'node.', scopes: [] },
            { text: 'x', scopes: ['property'] },
            { text: ' = ', scopes: [] },
            { text: 'xml', scopes: ['function'] },
            { text: ' ', scopes: [] },
            { text: '`', scopes: ['string'] }
          ],
          [
            { text: 'a ', scopes: ['string'] },
            { text: '${', scopes: ['string', 'interpolation'] },
            { text: 'b', scopes: ['string'] },
            { text: '}', scopes: ['string', 'interpolation'] },
            { text: '<img src="d">', scopes: ['string'] }
          ],
          [{ text: '`', scopes: ['string'] }, { text: ';', scopes: [] }]
        ]);
      });

      it('highlights the content after injections', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        buffer.setText('<script>\nhello();\n</script>\n<div>\n</div>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: htmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [
          [
            { text: '<', scopes: ['html'] },
            { text: 'script', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: 'hello', scopes: ['html', 'function'] },
            { text: '();', scopes: ['html'] }
          ],
          [
            { text: '</', scopes: ['html'] },
            { text: 'script', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: '<', scopes: ['html'] },
            { text: 'div', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: '</', scopes: ['html'] },
            { text: 'div', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ]
        ]);
      });

      it('updates a buffer\'s highlighting when a grammar with injectionRegex is added', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);

        buffer.setText('node.innerHTML = `\na ${b}<img src="d">\n`;');
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [
          [
            { text: 'node.', scopes: [] },
            { text: 'innerHTML', scopes: ['property'] },
            { text: ' = ', scopes: [] },
            { text: '`', scopes: ['string'] }
          ],
          [
            { text: 'a ', scopes: ['string'] },
            { text: '${', scopes: ['string', 'interpolation'] },
            { text: 'b', scopes: ['string'] },
            { text: '}', scopes: ['string', 'interpolation'] },
            { text: '<img src="d">', scopes: ['string'] }
          ],
          [{ text: '`', scopes: ['string'] }, { text: ';', scopes: [] }]
        ]);

        atom.grammars.addGrammar(htmlGrammar);
        await languageMode.nextTransaction;
        // TODO: Still need a `wait(0)` here and I'm not sure why.
        await wait(0);
        expectTokensToEqual(editor, [
          [
            { text: 'node.', scopes: [] },
            { text: 'innerHTML', scopes: ['property'] },
            { text: ' = ', scopes: [] },
            { text: '`', scopes: ['string'] },
            { text: '', scopes: ['string', 'html'] }
          ],
          [
            { text: 'a ', scopes: ['string', 'html'] },
            { text: '${', scopes: ['string', 'html', 'interpolation'] },
            { text: 'b', scopes: ['string', 'html'] },
            { text: '}', scopes: ['string', 'html', 'interpolation'] },
            { text: '<', scopes: ['string', 'html'] },
            { text: 'img', scopes: ['string', 'html', 'tag'] },
            { text: ' ', scopes: ['string', 'html'] },
            { text: 'src', scopes: ['string', 'html', 'attr'] },
            { text: '="d">', scopes: ['string', 'html'] }
          ],
          [{ text: '`', scopes: ['string'] }, { text: ';', scopes: [] }]
        ]);
      });

      it('updates a buffer’s highlighting when a new injection point is added to its grammar', async () => {
        const ejsGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          ejsGrammarPath,
          CSON.readFileSync(ejsGrammarPath)
        );

        await ejsGrammar.setQueryForTest('highlightsQuery', `
          ["<%=" "%>"] @directive
        `);

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'html',
          content: (node) => node.descendantsOfType('content')
        });

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText('<body>\n<script>\nb(<%= c.d %>)\n</script>\n</body>');
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: ejsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;


        spyOn(languageMode.rootLanguageLayer, '_populateInjections').and.callThrough();

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'javascript',
          content: (node) => node.descendantsOfType('code')
        });

        expect(
          languageMode.rootLanguageLayer._populateInjections
        ).toHaveBeenCalled();
      });

      it('does not update a specific layer’s injections if a newly added grammar is irrelevant to them', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);

        buffer.setText('node.innerHTML = `\na ${b}<img src="d">\n`;');
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        spyOn(languageMode.rootLanguageLayer, '_populateInjections').and.callThrough();

        const ejsGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          ejsGrammarPath,
          CSON.readFileSync(ejsGrammarPath)
        );

        await ejsGrammar.setQueryForTest('highlightsQuery', `
          ["<%=" "%>"] @directive
        `);

        atom.grammars.addGrammar(ejsGrammar);
        await languageMode.nextTransaction;
        // TODO: Still need a `wait(0)` here and I'm not sure why.
        await wait(0);

        expect(
          languageMode.rootLanguageLayer._populateInjections
        ).not.toHaveBeenCalled();
      });

      it('handles injections that intersect', async () => {

        const ejsGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          ejsGrammarPath,
          CSON.readFileSync(ejsGrammarPath)
        );

        await ejsGrammar.setQueryForTest('highlightsQuery', `
          ["<%=" "%>"] @directive
        `);

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'javascript',
          content: (node) => node.descendantsOfType('code')
        });

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'html',
          content: (node) => node.descendantsOfType('content')
        });

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText('<body>\n<script>\nb(<%= c.d %>)\n</script>\n</body>');
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: ejsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [
          [
            { text: '<', scopes: ['html'] },
            { text: 'body', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: '<', scopes: ['html'] },
            { text: 'script', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: 'b', scopes: ['html', 'function'] },
            { text: '(', scopes: ['html'] },
            { text: '<%=', scopes: ['html', 'directive'] },
            { text: ' c.', scopes: ['html'] },
            { text: 'd', scopes: ['html', 'property'] },
            { text: ' ', scopes: ['html'] },
            { text: '%>', scopes: ['html', 'directive'] },
            { text: ')', scopes: ['html'] }
          ],
          [
            { text: '</', scopes: ['html'] },
            { text: 'script', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ],
          [
            { text: '</', scopes: ['html'] },
            { text: 'body', scopes: ['html', 'tag'] },
            { text: '>', scopes: ['html'] }
          ]
        ]);
      });

      it('handles injections that are empty', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        buffer.setText('text = html');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [[{ text: 'text = html', scopes: [] }]]);

        buffer.append(' ``;');
        // await nextHighlightingUpdate(languageMode);
        await languageMode.nextTransaction;
        expectTokensToEqual(editor, [
          [
            { text: 'text = ', scopes: [] },
            { text: 'html', scopes: ['function'] },
            { text: ' ', scopes: [] },
            { text: '``', scopes: ['string'] },
            { text: ';', scopes: [] }
          ]
        ]);

        buffer.insert(
          { row: 0, column: buffer.getText().lastIndexOf('`') },
          '<div>'
        );
        await languageMode.nextTransaction;
        expect(buffer.getText()).toEqual(`text = html \`<div>\`;`);
        await wait(100);
        expectTokensToEqual(editor, [
          [
            { text: 'text = ', scopes: [] },
            { text: 'html', scopes: ['function'] },
            { text: ' ', scopes: [] },
            { text: '`', scopes: ['string'] },
            { text: '<', scopes: ['string', 'html'] },
            { text: 'div', scopes: ['string', 'html', 'tag'] },
            { text: '>', scopes: ['string', 'html'] },
            { text: '`', scopes: ['string'] },
            { text: ';', scopes: [] }
          ]
        ]);

        buffer.undo();
        await languageMode.nextTransaction;
        expectTokensToEqual(editor, [
          [
            { text: 'text = ', scopes: [] },
            { text: 'html', scopes: ['function'] },
            { text: ' ', scopes: [] },
            { text: '``', scopes: ['string'] },
            { text: ';', scopes: [] }
          ]
        ]);
      });

      it('handles injections with no highlights query', async () => {
        jasmine.useRealClock();
        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        htmlGrammar.highlightsQuery = false;
        // Pretend this grammar doesn't have a highlights query.
        spyOn(htmlGrammar, 'getQuery').and.returnValue(Promise.resolve(null));
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        buffer.setText('text = html`<p></p>`');
        await languageMode.atTransactionEnd();

        // An injection should still be able to add its root scope even when
        // its grammar has no `highlightsQuery`.
        let descriptor = editor.scopeDescriptorForBufferPosition([0, 15]);

        expect(descriptor.getScopesArray()).toContain('text.html.basic');
      });

      it('terminates comment token at the end of an injection, so that the next injection is NOT a continuation of the comment', async () => {
        jasmine.useRealClock();
        const ejsGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          ejsGrammarPath,
          CSON.readFileSync(ejsGrammarPath)
        );

        await ejsGrammar.setQueryForTest('highlightsQuery', `
          ["<%" "%>"] @directive
        `);

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'javascript',
          content: (node) => node.descendantsOfType('code'),
          newlinesBetween: true
        });

        ejsGrammar.addInjectionPoint({
          type: 'template',
          language: () => 'html',
          content: (node) => node.descendantsOfType('content')
        });

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText('<% // js comment %> b\n<% b() %>');
        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: ejsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [
          [
            { text: '<%', scopes: ['directive'] },
            { text: ' ', scopes: [] },
            { text: '// js comment ', scopes: ['comment'] },
            { text: '%>', scopes: ['directive'] },
            { text: ' ', scopes: [] },
            { text: 'b', scopes: ['html'] }
          ],
          [
            { text: '<%', scopes: ['directive'] },
            { text: ' ', scopes: [] },
            { text: 'b', scopes: ['function'] },
            { text: '() ', scopes: [] },
            { text: '%>', scopes: ['directive'] }
          ]
        ]);
      });

      it('only covers scope boundaries in parent layers if a nested layer has a boundary at the same position', async () => {
        const jsdocGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          jsdocGrammarPath,
          CSON.readFileSync(jsdocGrammarPath)
        );

        jsdocGrammar.setQueryForTest('highlightsQuery', '');

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(jsdocGrammar);

        editor.setGrammar(jsGrammar);
        editor.setText('/**\n*/\n{\n}');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expectTokensToEqual(editor, [
          [{ text: '/**', scopes: ['comment'] }],
          [{ text: '*/', scopes: ['comment'] }],
          [{ text: '{', scopes: [] }],
          [{ text: '}', scopes: [] }]
        ]);
      });

      it('reports scopes from shallower layers when they are at the start or end of an injection', async () => {
        jasmine.useRealClock();
        await atom.packages.activatePackage('language-javascript');

        let jsdocGrammar = atom.grammars.grammarForScopeName('source.jsdoc');
        await jsdocGrammar.setQueryForTest('highlightsQuery', `
          ((ERROR) @comment.block.js
            (#is? test.root true))
          (document) @comment.block.js

          (tag_name) @storage.type.class.jsdoc
        `);

        let jsGrammar = atom.grammars.grammarForScopeName('source.js');
        await jsGrammar.setQueryForTest('highlightsQuery', `
          ["{" "}"] @punctuation.brace
        `);

        editor.setGrammar(jsGrammar);
        editor.setText('/** @babel */\n{\n}');
        let languageMode = buffer.getLanguageMode();
        if (languageMode.ready) {
          await languageMode.ready;
          await languageMode.nextTransaction;
        }
        expectTokensToEqual(editor, [
          [
            { text: '/** ', scopes: ['comment block js'] },
            {
              text: '@babel',
              scopes: ['comment block js', 'storage type class jsdoc']
            },
            {
              text: ' */',
              scopes: ['comment block js']
            }
          ],
          [
            {
              text: '{',
              scopes: [
                'punctuation brace'
              ]
            }
          ],
          [
            {
              text: '}',
              scopes: [
                'punctuation brace'
              ]
            }
          ]
        ]);
      });

      it('respects the `includeChildren` property of injection points', async () => {
        const rustGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          rustGrammarPath,
          CSON.readFileSync(rustGrammarPath)
        );

        for (const nodeType of ['macro_invocation', 'macro_rule']) {
          atom.grammars.addInjectionPoint('source.rust', {
            type: nodeType,
            language() {
              return 'rust';
            },
            content(node) {
              return node.lastChild;
            },
            includeChildren: true,
            languageScope: null,
            coverShallowerScopes: true
          });
        }

        await rustGrammar.setQueryForTest('highlightsQuery', `
          (macro_invocation
            macro: (identifier) @macro
            (#set! capture.final true))

          (call_expression
            (field_expression
              (field_identifier) @function)
              (#set! capture.final true))

          ((field_identifier) @property
            (#set! capture.final true))

          ((identifier) @variable
            (#set! capture.shy true))
        `);

        atom.grammars.addGrammar(rustGrammar);

        // Macro call within another macro call.
        buffer.setText('assert_eq!(a.b.c(), vec![d.e()]); f.g();');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: rustGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        // There should not be duplicate scopes due to the root layer
        // and for the injected rust layer.
        expectTokensToEqual(editor, [
          [
            { text: 'assert_eq', scopes: ['macro'] },
            { text: '!(', scopes: [] },
            { text: 'a', scopes: ['variable'] },
            { text: '.', scopes: [] },
            { text: 'b', scopes: ['property'] },
            { text: '.', scopes: [] },
            { text: 'c', scopes: ['function'] },
            { text: '(), ', scopes: [] },
            { text: 'vec', scopes: ['macro'] },
            { text: '![', scopes: [] },
            { text: 'd', scopes: ['variable'] },
            { text: '.', scopes: [] },
            { text: 'e', scopes: ['function'] },
            { text: '()]); ', scopes: [] },
            { text: 'f', scopes: ['variable'] },
            { text: '.', scopes: [] },
            { text: 'g', scopes: ['function'] },
            { text: '();', scopes: [] }
          ]
        ]);
      });

      it('omits the injected grammar\'s base scope when `languageScope` is `null`', async () => {

        let customJsConfig = { ...jsConfig };
        let customJsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, customJsConfig);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (comment) @comment
          (property_identifier) @property
          (call_expression (identifier) @function)
          (template_string) @string
          (template_substitution
            ["\${" "}"] @interpolation)
        `);

        let customHtmlConfig = { ...htmlConfig };
        let customHtmlGrammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, customHtmlConfig);

        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (document) @html
          (tag_name) @tag
          (attribute_name) @attr
        `);

        customHtmlGrammar.addInjectionPoint({
          ...SCRIPT_TAG_INJECTION_POINT,
          languageScope: null
        });

        jasmine.useRealClock();
        atom.grammars.addGrammar(customJsGrammar);
        atom.grammars.addGrammar(customHtmlGrammar);
        buffer.setText('<script>\nhello();\n</script>\n<div>\n</div>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: customHtmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        let descriptor = languageMode.scopeDescriptorForPosition([1, 1]);
        expect(
          descriptor.getScopesArray().includes('source.js')
        ).toBe(false);
      });

      it('uses a custom base scope on the injected layer when `languageScope` is a string', async () => {

        let customJsConfig = { ...jsConfig };
        let customJsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, customJsConfig);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (comment) @comment
          (property_identifier) @property
          (call_expression (identifier) @function)
          (template_string) @string
          (template_substitution
            ["\${" "}"] @interpolation)
        `);

        let customHtmlConfig = { ...htmlConfig };
        let customHtmlGrammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, customHtmlConfig);

        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (document) @html
          (tag_name) @tag
          (attribute_name) @attr
        `);

        customHtmlGrammar.addInjectionPoint({
          ...SCRIPT_TAG_INJECTION_POINT,
          languageScope: 'source.js.embedded'
        });

        jasmine.useRealClock();
        atom.grammars.addGrammar(customJsGrammar);
        atom.grammars.addGrammar(customHtmlGrammar);
        buffer.setText('<script>\nhello();\n</script>\n<div>\n</div>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: customHtmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        let descriptor = languageMode.scopeDescriptorForPosition([1, 1]);
        expect(
          descriptor.getScopesArray().includes('source.js')
        ).toBe(false);
        expect(
          descriptor.getScopesArray().includes('source.js.embedded')
        ).toBe(true);
      });

      it('uses a custom base scope on the injected layer when `languageScope` is a function', async () => {

        let customJsConfig = { ...jsConfig };
        let customJsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, customJsConfig);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (comment) @comment
          (property_identifier) @property
          (call_expression (identifier) @function)
          (template_string) @string
          (template_substitution
            ["\${" "}"] @interpolation)
        `);

        let customHtmlConfig = { ...htmlConfig };
        let customHtmlGrammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, customHtmlConfig);

        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (document) @html
          (tag_name) @tag
          (attribute_name) @attr
        `);

        let timestamp = Date.now();

        customHtmlGrammar.addInjectionPoint({
          ...SCRIPT_TAG_INJECTION_POINT,
          languageScope: (grammar) => `${grammar.scopeName}.custom-${timestamp}`
        });

        jasmine.useRealClock();
        atom.grammars.addGrammar(customJsGrammar);
        atom.grammars.addGrammar(customHtmlGrammar);
        buffer.setText('<script>\nhello();\n</script>\n<div>\n</div>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: customHtmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        let descriptor = languageMode.scopeDescriptorForPosition([1, 1]);
        expect(
          descriptor.getScopesArray().includes('source.js')
        ).toBe(false);
        expect(
          descriptor.getScopesArray().includes(`source.js.custom-${timestamp}`)
        ).toBe(true);
      });

      it('allows multiple base scopes on the injected layer when `languageScope` is a function', async () => {

        let customJsConfig = { ...jsConfig };
        let customJsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, customJsConfig);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (comment) @comment
          (property_identifier) @property
          (call_expression (identifier) @function)
          (template_string) @string
          (template_substitution
            ["\${" "}"] @interpolation)
        `);

        let customHtmlConfig = { ...htmlConfig };
        let customHtmlGrammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, customHtmlConfig);

        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (document) @html
          (tag_name) @tag
          (attribute_name) @attr
        `);

        customHtmlGrammar.addInjectionPoint({
          ...SCRIPT_TAG_INJECTION_POINT,
          languageScope: (grammar, _buffer, range) => {
            return [grammar.scopeName, `meta.line${range.start.row}`];
          }
        });

        jasmine.useRealClock();
        atom.grammars.addGrammar(customJsGrammar);
        atom.grammars.addGrammar(customHtmlGrammar);
        buffer.setText('<script>\nhello();\n</script>\n<div>\n</div>\n<script>\ngoodbye();</script>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: customHtmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        let descriptor = languageMode.scopeDescriptorForPosition([1, 1]);
        expect(
          descriptor.getScopesArray().includes('source.js')
        ).toBe(true);
        expect(
          descriptor.getScopesArray().includes(`meta.line0`)
        ).toBe(true);
        expect(
          descriptor.getScopesArray().includes(`meta.line5`)
        ).toBe(false);

        descriptor = languageMode.scopeDescriptorForPosition([6, 1]);
        expect(
          descriptor.getScopesArray().includes('source.js')
        ).toBe(true);
        expect(
          descriptor.getScopesArray().includes(`meta.line5`)
        ).toBe(true);
        expect(
          descriptor.getScopesArray().includes(`meta.line0`)
        ).toBe(false);
      });

      it('notifies onDidTokenize listeners the first time all syntax highlighting is done', async () => {
        const promise = new Promise(resolve => {
          editor.onDidTokenize(event => {
            expectTokensToEqual(editor, [
              [
                { text: '<', scopes: ['html'] },
                { text: 'script', scopes: ['html', 'tag'] },
                { text: '>', scopes: ['html'] }
              ],
              [
                { text: 'hello', scopes: ['html', 'function'] },
                { text: '();', scopes: ['html'] }
              ],
              [
                { text: '</', scopes: ['html'] },
                { text: 'script', scopes: ['html', 'tag'] },
                { text: '>', scopes: ['html'] }
              ]
            ]);
            resolve();
          });
        });

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        buffer.setText('<script>\nhello();\n</script>');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: htmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await promise;
      });

      it('only offers nodes that match an injection point’s query', async () => {
        jasmine.useRealClock();
        let language = jasmine.createSpy('language').and.returnValue('html');
        jsGrammar.addInjectionPoint({
          ...HTML_TEMPLATE_LITERAL_INJECTION_POINT,
          query: `(call_expression arguments: (template_string)) @injection`,
          language
        });
        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);
        buffer.setText('foo();\nbar(1, 2);\nhtml `<b>x</b>`;');

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar, buffer, config: atom.config, grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        // Only the tagged template matched; `foo()` and `bar(1, 2)` never
        // reached JS.
        expect(language.calls.count()).toBe(1);
      });

      describe('in buffers tall enough to be processed in batches', () => {
        // Mirrors `INJECTION_BATCH_CHARS` in the language mode.
        const BATCH_CHARS = 128 * 1024;
        // Every row is padded to this many characters, newline included, so
        // that window boundaries fall at the start of known rows.
        const ROW_CHARS = 64;
        const ROWS_PER_WINDOW = BATCH_CHARS / ROW_CHARS; // 2048
        const INJECTION = 'html `<b>x</b>`;';

        // Long enough for three windows: rows 0–2048, 2048–4096, and
        // 4096–4596.
        const TOTAL_ROWS = 2 * ROWS_PER_WINDOW + 500;
        const SINGLE_LINE_ROWS = [10, 3000, 4400];
        // A multi-line injection that crosses the first window boundary, so
        // both windows see its `call_expression`.
        const BOUNDARY_ROW = ROWS_PER_WINDOW - 1;
        const EXPECTED_ROWS = [10, BOUNDARY_ROW, 3000, 4400];

        function row(text) {
          return text.padEnd(ROW_CHARS - 1);
        }

        function buildTallText(totalRows = TOTAL_ROWS, singleLineRows = SINGLE_LINE_ROWS) {
          let lines = new Array(totalRows).fill(row('a;'));
          for (let r of singleLineRows) {
            lines[r] = row(INJECTION);
          }
          if (totalRows > BOUNDARY_ROW + 2) {
            lines[BOUNDARY_ROW] = row('html `<b>');
            lines[BOUNDARY_ROW + 1] = row('x');
            lines[BOUNDARY_ROW + 2] = row('</b>`;');
          }
          return lines.join('\n');
        }

        // `LanguageLayer` isn't exported, and a language mode creates its
        // root layer and starts its first update in back-to-back promise
        // callbacks — too late to spy on the instance. So we spy on the
        // prototype, borrowed from a throwaway language mode.
        async function getLanguageLayerPrototype() {
          let scratchBuffer = new TextBuffer({ text: '' });
          let scratchMode = new WASMTreeSitterLanguageMode({
            grammar: jsGrammar,
            buffer: scratchBuffer,
            config: atom.config,
            grammars: atom.grammars
          });
          await scratchMode.ready;
          let proto = Object.getPrototypeOf(scratchMode.rootLanguageLayer);
          scratchMode.destroy();
          return proto;
        }

        function injectionRowsOf(languageMode) {
          return Array.from(languageMode.rootLanguageLayer.childLayerMarkers)
            .map(marker => marker.getRange().start.row)
            .sort((a, b) => a - b);
        }

        async function loadTallBuffer(text = buildTallText(), { budgetMs } = {}) {
          atom.grammars.addGrammar(jsGrammar);
          atom.grammars.addGrammar(htmlGrammar);
          let proto = await getLanguageLayerPrototype();
          let batchSpy = spyOn(proto, '_populateInjectionsInBatches').and.callThrough();

          buffer.setText(text);
          const languageMode = new WASMTreeSitterLanguageMode({
            grammar: jsGrammar, buffer, config: atom.config, grammars: atom.grammars
          });
          // The first update waits for promises, so this is set in time.
          if (budgetMs !== undefined) { languageMode.injectionTaskBudgetMs = budgetMs; }
          buffer.setLanguageMode(languageMode);
          await languageMode.ready;
          await languageMode.atTransactionEnd();
          return { languageMode, batchSpy };
        }

        it('finds the same injections as an unbatched pass, without duplicates', async () => {
          jasmine.useRealClock();
          let { languageMode, batchSpy } = await loadTallBuffer();

          expect(batchSpy.calls.all().some(call => call.object.depth === 0)).toBe(true);
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS);
        });

        it('finds the same injections when the injection point has a query', async () => {
          jasmine.useRealClock();
          jsGrammar.removeInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);
          jsGrammar.addInjectionPoint({
            ...HTML_TEMPLATE_LITERAL_INJECTION_POINT,
            query: `(call_expression arguments: (template_string)) @injection`
          });
          let { languageMode, batchSpy } = await loadTallBuffer();

          expect(batchSpy.calls.all().some(call => call.object.depth === 0)).toBe(true);
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS);
        });

        it('batches a long buffer with no newlines', async () => {
          jasmine.useRealClock();
          // One row of `a;a;a;…`, with injections near the start, straddling
          // the first window boundary, and in the third window.
          let text = '';
          let expectedColumns = [];
          const fillTo = (index) => {
            text += 'a;'.repeat(Math.floor((index - text.length) / 2));
          };
          for (let target of [20, BATCH_CHARS - 8, 2 * BATCH_CHARS + 1000]) {
            fillTo(target);
            expectedColumns.push(text.length);
            text += INJECTION;
          }
          fillTo(2 * BATCH_CHARS + 50000);

          let { languageMode, batchSpy } = await loadTallBuffer(text);

          expect(buffer.getLineCount()).toBe(1);
          expect(batchSpy.calls.all().some(call => call.object.depth === 0)).toBe(true);
          let columns = Array.from(languageMode.rootLanguageLayer.childLayerMarkers)
            .map(marker => marker.getRange().start.column)
            .sort((a, b) => a - b);
          expect(columns).toEqual(expectedColumns);
        });

        it('finds every injection when it yields at every opportunity', async () => {
          jasmine.useRealClock();
          let { languageMode, batchSpy } = await loadTallBuffer(buildTallText(), { budgetMs: 0 });

          expect(batchSpy.calls.all().some(call => call.object.depth === 0)).toBe(true);
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS);
        });

        it('applies and parses injections before the pass reaches the next window', async () => {
          jasmine.useRealClock();
          atom.grammars.addGrammar(jsGrammar);
          atom.grammars.addGrammar(htmlGrammar);
          let proto = await getLanguageLayerPrototype();

          // When the root layer queries its second window, look at what the
          // first window produced.
          const originalCandidates = proto._injectionCandidatesForRange;
          let rootWindowCalls = 0;
          let seenAtSecondWindow = null;
          spyOn(proto, '_injectionCandidatesForRange').and.callFake(function (...args) {
            if (this.depth === 0 && ++rootWindowCalls === 2) {
              seenAtSecondWindow = Array.from(this.childLayerMarkers).map(marker => ({
                row: marker.getRange().start.row,
                parsed: !!marker.languageLayer.tree
              }));
            }
            return originalCandidates.apply(this, args);
          });

          buffer.setText(buildTallText());
          const languageMode = new WASMTreeSitterLanguageMode({
            grammar: jsGrammar, buffer, config: atom.config, grammars: atom.grammars
          });
          buffer.setLanguageMode(languageMode);
          await languageMode.ready;
          await languageMode.atTransactionEnd();

          // The injection that crosses into the second window starts in the
          // first, so the first window found it too.
          expect(seenAtSecondWindow).toEqual([
            { row: 10, parsed: true },
            { row: BOUNDARY_ROW, parsed: true }
          ]);
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS);
        });

        it('reuses existing injection layers when a batched pass revisits them', async () => {
          jasmine.useRealClock();
          let { languageMode } = await loadTallBuffer(buildTallText(), { budgetMs: 0 });
          let layer = languageMode.rootLanguageLayer;
          let markersBefore = Array.from(layer.childLayerMarkers);
          let batchSpy = layer._populateInjectionsInBatches;
          batchSpy.calls.reset();

          // Revisit the whole buffer, as adding an injection point does.
          await layer._populateInjections(
            new Range(Point.ZERO, Point.INFINITY),
            null
          );

          expect(batchSpy).toHaveBeenCalled();
          expect(Array.from(layer.childLayerMarkers)).toEqual(markersBefore);
          for (let marker of markersBefore) {
            expect(marker.languageLayer.destroyed).toBeFalsy();
          }
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS);
        });

        it('finishes the job on the next update if the buffer changes mid-batch', async () => {
          jasmine.useRealClock();
          atom.grammars.addGrammar(jsGrammar);
          atom.grammars.addGrammar(htmlGrammar);
          let proto = await getLanguageLayerPrototype();

          // After the root layer's first window, schedule an edit. It's queued
          // before the pass's next `setImmediate`, so it lands at that yield
          // and the pass must abandon its work.
          const originalCandidates = proto._injectionCandidatesForRange;
          let rootWindowCalls = 0;
          spyOn(proto, '_injectionCandidatesForRange').and.callFake(function (...args) {
            if (this.depth === 0) {
              rootWindowCalls++;
              if (rootWindowCalls === 1) {
                setImmediate(() => buffer.insert([0, 0], 'b;\n'));
              }
            }
            return originalCandidates.apply(this, args);
          });

          buffer.setText(buildTallText());
          const languageMode = new WASMTreeSitterLanguageMode({
            grammar: jsGrammar, buffer, config: atom.config, grammars: atom.grammars
          });
          // Yield at every opportunity, so that the pass can't finish before
          // the edit lands.
          languageMode.injectionTaskBudgetMs = 0;
          buffer.setLanguageMode(languageMode);
          await languageMode.ready;
          // The edit's transaction was adopted by the initial update; it must
          // still settle, without waiting for another edit.
          await languageMode.atTransactionEnd();

          // One full pass is three windows; the abandoned pass adds at least
          // one more.
          expect(rootWindowCalls).toBeGreaterThan(3);
          expect(languageMode.rootLanguageLayer.pendingInjectionMarker).toBeFalsy();
          // Every injection is present, shifted down by the inserted line.
          expect(injectionRowsOf(languageMode)).toEqual(EXPECTED_ROWS.map(row => row + 1));
        });

        it('tracks an abandoned range through the edit that interrupted it', async () => {
          jasmine.useRealClock();
          atom.grammars.addGrammar(jsGrammar);
          atom.grammars.addGrammar(htmlGrammar);

          buffer.setText(new Array(1000).fill('a;').join('\n'));
          const languageMode = new WASMTreeSitterLanguageMode({
            grammar: jsGrammar, buffer, config: atom.config, grammars: atom.grammars
          });
          // Yield at every opportunity, so that the pass can't finish before
          // the edit lands.
          languageMode.injectionTaskBudgetMs = 0;
          buffer.setLanguageMode(languageMode);
          await languageMode.ready;

          // Paste a block tall enough to be gathered in batches into the
          // middle of the buffer, so the batched range doesn't reach the end
          // of the buffer. One injection sits near the block's end.
          const PASTE_ROW = 500;
          const BLOCK_ROWS = ROWS_PER_WINDOW + 1000;
          const BLOCK_INJECTION_ROWS = [10, BLOCK_ROWS - 5];

          // After the paste's first window, insert lines above the batched
          // range. The abandoned range must move down with the text, or the
          // injection near the block's end falls outside it.
          const INSERTED_ROWS = 100;
          let layer = languageMode.rootLanguageLayer;
          const originalCandidates = layer._injectionCandidatesForRange;
          let windowCalls = 0;
          spyOn(layer, '_injectionCandidatesForRange').and.callFake(function (...args) {
            windowCalls++;
            if (windowCalls === 1) {
              setImmediate(() => {
                buffer.insert([0, 0], 'b;\n'.repeat(INSERTED_ROWS));
              });
            }
            return originalCandidates.apply(this, args);
          });

          buffer.insert([PASTE_ROW, 0], buildTallText(BLOCK_ROWS, BLOCK_INJECTION_ROWS) + '\n');
          await languageMode.atTransactionEnd();
          await languageMode.atTransactionEnd();

          expect(windowCalls).toBeGreaterThan(2);
          expect(layer.pendingInjectionMarker).toBeFalsy();
          // `buildTallText` also adds the injection at `BOUNDARY_ROW`.
          expect(injectionRowsOf(languageMode)).toEqual(
            [10, BOUNDARY_ROW, BLOCK_ROWS - 5].map(row => row + PASTE_ROW + INSERTED_ROWS)
          );
        });
      });
    });
  });

  describe('highlighting after random changes', () => {
    let originalTimeout;

    beforeEach(() => {
      originalTimeout = jasmine.DEFAULT_TIMEOUT_INTERVAL;
      jasmine.DEFAULT_TIMEOUT_INTERVAL = 60 * 1000;
    });

    afterEach(() => {
      jasmine.DEFAULT_TIMEOUT_INTERVAL = originalTimeout;
    });

    it('matches the highlighting of a freshly-opened editor', async () => {
      jasmine.useRealClock();

      const text = fs.readFileSync(
        path.join(__dirname, 'fixtures', 'sample.js'),
        'utf8'
      );
      atom.grammars.loadGrammarSync(jsGrammarPath);
      atom.grammars.assignLanguageMode(buffer, 'source.js');
      // buffer.getLanguageMode().syncTimeoutMicros = 0;

      const initialSeed = Date.now();
      for (let i = 0, trialCount = 10; i < trialCount; i++) {
        let seed = initialSeed + i;
        // seed = 1796494813307
        const random = Random(seed);

        // Parse the initial content and render all of the screen lines.
        buffer.setText(text);
        buffer.clearUndoStack();
        let languageModeA = buffer.getLanguageMode();
        // await buffer.getLanguageMode().parseCompletePromise();
        expect(languageModeA instanceof WASMTreeSitterLanguageMode).toBe(true);
        await languageModeA.ready;
        editor.displayLayer.getScreenLines();

        // Make several random edits.
        for (let j = 0, editCount = 1 + random(4); j < editCount; j++) {
          const editRoll = random(10);
          const range = getRandomBufferRange(random, buffer);

          if (editRoll < 2) {
            const linesToInsert = buildRandomLines(
              random,
              range.getExtent().row + 1
            );
            // console.log('replace', range.toString(), JSON.stringify(linesToInsert))
            buffer.setTextInRange(range, linesToInsert);
          } else if (editRoll < 5) {
            // console.log('delete', range.toString())
            buffer.delete(range);
          } else {
            const linesToInsert = buildRandomLines(random, 3);
            // console.log('insert', range.start.toString(), JSON.stringify(linesToInsert))
            buffer.insert(range.start, linesToInsert);
          }

          // console.log(buffer.getText())

          // Sometimes, let the parse complete before re-rendering.
          // Sometimes re-render and move on before the parse completes.
          // if (random(2)) await buffer.getLanguageMode().parseCompletePromise();
          await buffer.getLanguageMode().nextTransaction;
          editor.displayLayer.getScreenLines();
        }

        // Revert the edits, because Tree-sitter's error recovery is somewhat path-dependent,
        // and we want a state where the tree parse result is guaranteed.
        while (buffer.undo()) {}

        // Create a fresh buffer and editor with the same text.
        const buffer2 = new TextBuffer(buffer.getText());
        const editor2 = new TextEditor({ buffer: buffer2 });
        atom.grammars.assignLanguageMode(buffer2, 'source.js');

        // Verify that the the two buffers have the same syntax highlighting.
        let languageModeB = buffer.getLanguageMode();
        expect(languageModeB instanceof WASMTreeSitterLanguageMode).toBe(true);
        await languageModeB.ready;
        expect(languageModeA.tree.rootNode.toString()).toEqual(
          languageModeB.tree.rootNode.toString(),
          `Seed: ${seed}`
        );

        // TODO: `wait(0)` works here when awaiting the next transaction
        // doesn't. Not sure why.
        await wait(0);

        for (let j = 0, n = editor.getScreenLineCount(); j < n; j++) {
          const tokens1 = editor.tokensForScreenRow(j);
          const tokens2 = editor2.tokensForScreenRow(j);
          expect(tokens1).toEqual(tokens2, `Seed: ${seed}, screen line: ${j}`);
        }
      }
    });
  });

  describe('.suggestedIndentForBufferRow', () => {
    let editor;

    describe('javascript', () => {
      beforeEach(async () => {
        editor = await atom.workspace.open('sample.js', { autoIndent: false });
        await atom.packages.activatePackage('language-javascript');
        await editor.getBuffer().getLanguageMode().ready;
      });

      it('bases indentation off of the previous non-blank line', () => {
        expect(editor.suggestedIndentForBufferRow(0)).toBe(0);
        expect(editor.suggestedIndentForBufferRow(1)).toBe(1);
        expect(editor.suggestedIndentForBufferRow(2)).toBe(2);
        expect(editor.suggestedIndentForBufferRow(5)).toBe(3);
        expect(editor.suggestedIndentForBufferRow(7)).toBe(2);
        expect(editor.suggestedIndentForBufferRow(9)).toBe(1);
        expect(editor.suggestedIndentForBufferRow(11)).toBe(1);
      });

      it('does not take invisibles into account', () => {
        editor.update({ showInvisibles: true });
        expect(editor.suggestedIndentForBufferRow(0)).toBe(0);
        expect(editor.suggestedIndentForBufferRow(1)).toBe(1);
        expect(editor.suggestedIndentForBufferRow(2)).toBe(2);
        expect(editor.suggestedIndentForBufferRow(5)).toBe(3);
        expect(editor.suggestedIndentForBufferRow(7)).toBe(2);
        expect(editor.suggestedIndentForBufferRow(9)).toBe(1);
        expect(editor.suggestedIndentForBufferRow(11)).toBe(1);
      });
    });

    describe('css', () => {
      beforeEach(async () => {
        editor = await atom.workspace.open('css.css', { autoIndent: true });
        await atom.packages.activatePackage('language-source');
        await atom.packages.activatePackage('language-css');
        await editor.getBuffer().getLanguageMode().ready;
      });

      it('does not return negative values (regression)', async () => {
        jasmine.useRealClock();
        editor.setText('.test {\npadding: 0;\n}');
        await wait(0);
        expect(editor.suggestedIndentForBufferRow(2)).toBe(0);

        editor.setText('@media screen {\n  .test {\n    padding: 0;\n  }\n}');
        await wait(0);
        expect(editor.suggestedIndentForBufferRow(3)).toBe(1);
      });
    });
  });

  describe('.suggestedIndentForBufferRows', () => {
    beforeEach(async () => {
      await atom.packages.activatePackage('language-javascript');
    })

    it('works correctly when straddling an injection boundary', async () => {

      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      // `suggestedIndentForBufferRows` should use the HTML grammar to
      // determine the indent level of `let foo` rather than the JS grammar.
      //
      // And on line 5, it should use the JavaScript grammar to determine
      // `</script>`'s _initial_ indentation level, but the HTML grammar to
      // determine whether to dedent relative to that initial level.
      buffer.setText(dedent`
        <script>
          let foo;
          if (foo) {
            debug(true);
          }
        </script>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let map = languageMode.suggestedIndentForBufferRows(0, 5, editor.getTabLength());

      expect(Array.from(map.values())).toEqual([0, 1, 1, 2, 1, 0]);
    });

    it('works correctly when straddling an injection boundary, even in the presence of whitespace', async () => {
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      // This is just like the test above, except that we're indented a bit.
      // Now the edge of the injection isn't at the beginning of the line; it's
      // at the beginning of the first _text_ on the line.
      buffer.setText(dedent`
        <html>
          <head>
            <script>
              let foo;
              if (foo) {
                debug(true);
              }
            </script>
          </head>
        </html>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let map = languageMode.suggestedIndentForBufferRows(0, 9, editor.getTabLength());

      expect(Array.from(map.values())).toEqual([0, 1, 2, 3, 3, 4, 3, 2, 1, 0]);
    })
  });

  describe('folding', () => {
    it('can fold nodes that start and end with specified tokens', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
      [
        (statement_block)
        (switch_body)
        (class_body)
        (object)
        (formal_parameters)
      ] @fold
      `);

      buffer.setText(dedent`
        module.exports =
        class A {
          getB (c,
                d,
                e) {
            return this.f(g)
          }
        }
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(false);
      expect(editor.isFoldableAtBufferRow(1)).toBe(true);
      expect(editor.isFoldableAtBufferRow(2)).toBe(true);
      expect(editor.isFoldableAtBufferRow(3)).toBe(false);
      expect(editor.isFoldableAtBufferRow(4)).toBe(true);
      expect(editor.isFoldableAtBufferRow(5)).toBe(false);

      editor.foldBufferRow(2);
      expect(getDisplayText(editor)).toBe(dedent`
        module.exports =
        class A {
          getB (c,…) {
            return this.f(g)
          }
        }
      `);

      editor.foldBufferRow(4);
      expect(getDisplayText(editor)).toBe(dedent`
        module.exports =
        class A {
          getB (c,…) {…}
        }
      `);
    });

    it('folds entire buffer rows when necessary to keep words on separate lines', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
      [
        (switch_body)
        (class_body)
        (object)
        (formal_parameters)
      ] @fold

      ((if_statement
        consequence: (statement_block) @fold)
        (#set! fold.offsetEnd -1))

      (else_clause (statement_block) @fold)

      (statement_block) @fold
      `);

      buffer.setText(dedent`
        if (a) {
          b
        } else if (c) {
          d
        } else {
          e
        }
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      // NOTE: I had to decrement all the line numbers to get this test to
      // pass, but that matches up with my expectations just from experimenting
      // in the editor. I have no idea how the `TreeSitterLanguageMode` specs
      // get this to pass with the wrong line numbers.

      // Avoid bringing the `else if...` up onto the same screen line as the
      // preceding `if`.
      editor.foldBufferRow(0);
      editor.foldBufferRow(2);
      expect(getDisplayText(editor)).toBe(dedent`
        if (a) {…
        } else if (c) {…
        } else {
          e
        }
      `);

      // It's ok to bring the final `}` onto the same screen line as the
      // preceding `else`.
      editor.foldBufferRow(4);
      expect(getDisplayText(editor)).toBe(dedent`
        if (a) {…
        } else if (c) {…
        } else {…}
      `);
    });

    it('can fold nodes of specified types', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
      (jsx_element
        (jsx_opening_element ">" @fold)
        (#set! fold.endAt parent.parent.lastChild.startPosition)
        (#set! fold.offsetEnd -1)
      )

      (jsx_element
        (jsx_opening_element) @fold
        (#set! fold.endAt lastChild.previousSibling.endPosition))

      ((jsx_self_closing_element) @fold
        (#set! fold.endAt lastChild.startPosition))
      `);

      buffer.setText(dedent`
        const element1 = <Element
          className='submit'
          id='something' />

        const element2 = <Element>
          <span>hello</span>
          <span>world</span>
        </Element>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(true);
      expect(editor.isFoldableAtBufferRow(1)).toBe(false);
      expect(editor.isFoldableAtBufferRow(2)).toBe(false);
      expect(editor.isFoldableAtBufferRow(3)).toBe(false);
      expect(editor.isFoldableAtBufferRow(4)).toBe(true);
      expect(editor.isFoldableAtBufferRow(5)).toBe(false);

      editor.foldBufferRow(0);
      expect(getDisplayText(editor)).toBe(dedent`
        const element1 = <Element…/>

        const element2 = <Element>
          <span>hello</span>
          <span>world</span>
        </Element>
      `);

      editor.foldBufferRow(4);
      expect(getDisplayText(editor)).toBe(dedent`
        const element1 = <Element…/>

        const element2 = <Element>…
        </Element>
      `);
    });

    it('updates its fold cache properly when `fold.invalidateOnChange` is specified', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, htmlConfig);

      await grammar.setQueryForTest('foldsQuery', scm`
        (element
          (start_tag
            (tag_name) @_IGNORE_
             ">" @fold)
          (#set! fold.endAt parent.parent.lastNamedChild.startPosition)
          (#set! fold.adjustToEndOfPreviousRow true)
        )

        (element
          (start_tag
            (tag_name) @_IGNORE_) @fold
          (#set! fold.invalidateOnChange true)
          (#set! fold.endAt lastChild.startPosition)
          (#set! fold.adjustToEndOfPreviousRow true))
      `);

      // This is almost the exact scenario that created the need for this
      // predicate. Since we use `adjustToEndOfPreviousRow`, this fold won't be
      // valid in the below scenario because it'd start and end on row 0.
      buffer.setText(dedent`
        <div
          foo="bar">
          <span>hello</span>
          <span>world</span>
        </div>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(false);
      expect(editor.isFoldableAtBufferRow(1)).toBe(true);
      expect(editor.isFoldableAtBufferRow(2)).toBe(false);
      expect(editor.isFoldableAtBufferRow(3)).toBe(false);
      expect(editor.isFoldableAtBufferRow(4)).toBe(false);

      editor.setCursorBufferPosition([1, 11]);
      editor.insertText('\n');
      await languageMode.atTransactionEnd();

      // It's only after we make this edit — and `start_tag` ends on row 2
      // instead of row 1 — that the fold becomes valid, since now the fold
      // range will start at row 0 and end at row 1. But without
      // `fold.invalidateOnChange`, we wouldn't know that the change on line 1
      // could have any effect on whether row 0 was foldable.
      expect(editor.getText()).toBe(dedent`
        <div
          foo="bar"
        >
          <span>hello</span>
          <span>world</span>
        </div>
      `)

      expect(editor.isFoldableAtBufferRow(0)).toBe(true);
      expect(editor.isFoldableAtBufferRow(1)).toBe(false);
      expect(editor.isFoldableAtBufferRow(2)).toBe(true);
      expect(editor.isFoldableAtBufferRow(3)).toBe(false);
      expect(editor.isFoldableAtBufferRow(4)).toBe(false);
    });

    it('understands custom predicates', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, htmlConfig);

      await grammar.setQueryForTest('foldsQuery', scm`
        ((element
          (start_tag
            (tag_name) @_IGNORE_.tag)) @_IGNORE_.element
            (#eq? @_IGNORE_.tag "div")
            (#set! isDiv true))

        ; Make self-closing elements foldable only when they're ancestors of
        ; DIVs. This is a very silly thing to do.
        ((element
          (start_tag
            (tag_name) @_IGNORE_) @fold)
          (#match? @_IGNORE_ "^(area|base|br|col|embed|hr|img|input|keygen|link|meta|param|source|track|wbr)$")
          (#set! test.descendantOfNodeWithData "isDiv")
          (#set! capture.final)
        )

      `);

      buffer.setText(dedent`
        <img
          foo="bar"
          baz="thud"
          troz="zort"
        >

        <div>
          <img
            foo="bar"
            baz="thud"
            troz="zort"
          >
        </div>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(false);
      expect(editor.isFoldableAtBufferRow(7)).toBe(true);
    });

    it('can fold entire nodes when no start or end parameters are specified', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
      ((comment) @fold
        (#set! fold.endAt endPosition)
        (#set! fold.adjustEndColumn 0))
      `);

      buffer.setText(dedent`
        /**
         * Important
         */
        const x = 1 /*
          Also important
        */
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(true);
      expect(editor.isFoldableAtBufferRow(1)).toBe(false);
      expect(editor.isFoldableAtBufferRow(2)).toBe(false);
      expect(editor.isFoldableAtBufferRow(3)).toBe(true);
      expect(editor.isFoldableAtBufferRow(4)).toBe(false);

      editor.foldBufferRow(0);
      expect(getDisplayText(editor)).toBe(dedent`
        /**… */
        const x = 1 /*
          Also important
        */
      `);

      editor.foldBufferRow(3);
      expect(getDisplayText(editor)).toBe(dedent`
        /**… */
        const x = 1 /*…*/
      `);
    });

    it('folds between arbitrary points in the buffer with @fold.start and @fold.end markers', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, cGrammarPath, cConfig);

      await grammar.setQueryForTest('foldsQuery', `
      ["#ifndef" "#ifdef" "#elif" "#else"] @fold.start
      ["#elif" "#else" "#endif"] @fold.end
      `);

      buffer.setText(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32

        #include <windows.h>
        const char *path_separator = "\\";

        #elif defined MACOS

        #include <carbon.h>
        const char *path_separator = "/";

        #else

        #include <dirent.h>
        const char *path_separator = "/";

        #endif

        #endif
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(true);

      editor.foldBufferRow(3);
      expect(getDisplayText(editor)).toBe(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32…
        #elif defined MACOS

        #include <carbon.h>
        const char *path_separator = "/";

        #else

        #include <dirent.h>
        const char *path_separator = "/";

        #endif

        #endif
      `);

      editor.foldBufferRow(8);
      expect(getDisplayText(editor)).toBe(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32…
        #elif defined MACOS…
        #else

        #include <dirent.h>
        const char *path_separator = "/";

        #endif

        #endif
      `);

      editor.foldBufferRow(0);
      expect(getDisplayText(editor)).toBe(dedent`
        #ifndef FOO_H_…
        #endif
      `);

      console.time('folding all');
      editor.foldAllAtIndentLevel(1);
      console.timeEnd('folding all');
      expect(getDisplayText(editor)).toBe(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32…
        #elif defined MACOS…
        #else…
        #endif

        #endif
      `);
    });

    it('allows fold adjustments to be applied to @fold.end markers', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, cGrammarPath, cConfig);

      // In addition to nudging the fold ending position forward one character,
      // it also precludes the automatic “adjust to end of previous line”
      // behavior. So the fold will expand by one row and one column.
      await grammar.setQueryForTest('foldsQuery', `
      ["#ifndef" "#ifdef" "#elif" "#else"] @fold.start
      (["#elif" "#else" "#endif"] @fold.end
       (#set! fold.offsetEnd 1))
      `);

      buffer.setText(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32

        #include <windows.h>
        const char *path_separator = "\\";

        #elif defined MACOS

        #include <carbon.h>
        const char *path_separator = "/";

        #else

        #include <dirent.h>
        const char *path_separator = "/";

        #endif

        #endif
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(editor.isFoldableAtBufferRow(0)).toBe(true);

      editor.foldBufferRow(3);
      expect(getDisplayText(editor)).toBe(dedent`
        #ifndef FOO_H_
        #define FOO_H_

        #ifdef _WIN32…elif defined MACOS

        #include <carbon.h>
        const char *path_separator = "/";

        #else

        #include <dirent.h>
        const char *path_separator = "/";

        #endif

        #endif
      `);
    });

    it('does not fold when the start and end parameters match the same child', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, htmlGrammarPath, htmlConfig);

      await grammar.setQueryForTest('foldsQuery', `
        (element) @fold
      `);

      buffer.setText(dedent`
        <head>
        <meta name='key-1' content='value-1'>
        <meta name='key-2' content='value-2'>
        </head>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      // Void elements have only one child
      expect(editor.isFoldableAtBufferRow(1)).toBe(false);
      expect(editor.isFoldableAtBufferRow(2)).toBe(false);

      editor.foldBufferRow(0);
      expect(getDisplayText(editor)).toBe(dedent`
        <head>…</head>
      `);
    });

    it('does not enumerate redundant folds', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
        (statement_block) @fold
        (object) @fold
      `);

      // This odd way of formatting code produces a scenario where two folds
      // would start on the same line. The second of the two folds would never
      // be seen when toggling the fold on that line, so we shouldn't treat it
      // as a valid fold for any other purpose.
      buffer.setText(dedent`
        if (foo) {results.push({
          bar: 'baz'
        })}
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let ranges = languageMode.getFoldableRanges();
      expect(ranges.length).toBe(1);
    })

    it('is not flummoxed by redundant folds when performing foldAllAtIndentLevel', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
        (statement_block) @fold
        (object) @fold
      `);

      buffer.setText(dedent`
        function foo() {
          if (true) {
            if (foo) {results.push({
              bar: 'baz'
            })}
          }
        }

        function bar() {
          if (false) {
            // TODO
          }
        }
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.foldAllAtIndentLevel(1);
      expect(getDisplayText(editor)).toBe(dedent`
        function foo() {
          if (true) {…}
        }

        function bar() {
          if (false) {…}
        }
      `);

      buffer.setText(dedent`
        function foo() {
          if (true) {
            if (foo) {
            results.push({
              bar: 'baz'
            })}
          }
        }

        function bar() {
          if (false) {
            // TODO
          }
        }
      `);
      await languageMode.atTransactionEnd();

      editor.foldAllAtIndentLevel(1);
      expect(getDisplayText(editor)).toBe(dedent`
        function foo() {
          if (true) {…}
        }

        function bar() {
          if (false) {…}
        }
      `);
    })

    it('can handle folds that share boundaries with other folds', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars,
        pythonGrammarPath,
        CSON.readFileSync(pythonGrammarPath)
      );
      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);

      buffer.setText(dedent`
        class Example:
            def get_dimension_values(self):
                while True:
                    do_something()

            def wont_fold(self):
                pass
      `);
      await languageMode.ready;

      editor.foldAllAtIndentLevel(1);

      expect(getDisplayText(editor)).toBe(dedent`
        class Example:
            def get_dimension_values(self):…

            def wont_fold(self):…
      `);
    })

    it('can target named vs anonymous nodes as fold boundaries', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, rubyGrammarPath, rubyConfig);

      await grammar.setQueryForTest('foldsQuery', `
        ((if
          alternative: [(elsif) (else)]) @fold
          (#set! fold.endAt firstNamedChild.nextNamedSibling.nextNamedSibling.startPosition)
          (#set! fold.offsetEnd -1))

        ((elsif
          consequence: [(then) (elsif)]) @fold
          (#set! fold.endAt firstNamedChild.nextNamedSibling.nextNamedSibling.startPosition)
          (#set! fold.offsetEnd -1))

        ((else) @fold
          (#set! fold.endAt endPosition))

        (if) @fold
      `);

      buffer.setText(dedent`
        if a
          b
        elsif c
          d
        else
          e
        end
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(languageMode.tree.rootNode.toString()).toBe(
        '(program (if condition: (identifier) consequence: (then ' +
          '(identifier)) ' +
          'alternative: (elsif condition: (identifier) consequence: (then ' +
          '(identifier)) ' +
          'alternative: (else ' +
          '(identifier)))))'
      );

      editor.foldBufferRow(2);
      expect(getDisplayText(editor)).toBe(dedent`
        if a
          b
        elsif c…
        else
          e
        end
      `);

      editor.foldBufferRow(4);
      expect(getDisplayText(editor)).toBe(dedent`
        if a
          b
        elsif c…
        else…
        end
      `);
    });

    it('updates fold locations when the buffer changes', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('foldsQuery', `
        [
          (switch_body)
          (class_body)
          (object)
          (formal_parameters)
          (statement_block) @fold
        ] @fold
      `);

      buffer.setText(dedent`
        class A {
          // a
          constructor (b) {
            this.b = b
          }
        }
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      languageMode.isFoldableCache = [];

      expect(languageMode.isFoldableAtRow(0)).toBe(true);
      expect(languageMode.isFoldableAtRow(1)).toBe(false);
      expect(languageMode.isFoldableAtRow(2)).toBe(true);
      expect(languageMode.isFoldableAtRow(3)).toBe(false);
      expect(languageMode.isFoldableAtRow(4)).toBe(false);

      buffer.insert([0, 0], '\n');

      expect(languageMode.isFoldableAtRow(0)).toBe(false);
      expect(languageMode.isFoldableAtRow(1)).toBe(true);
      expect(languageMode.isFoldableAtRow(2)).toBe(false);
      expect(languageMode.isFoldableAtRow(3)).toBe(true);
      expect(languageMode.isFoldableAtRow(4)).toBe(false);
    });

    describe('when folding a node that ends with a line break', () => {
      it('ends the fold at the end of the previous line', async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars,
          pythonGrammarPath,
          CSON.readFileSync(pythonGrammarPath)
        );

        await grammar.setQueryForTest('foldsQuery', `
        ([
          (function_definition)
          (class_definition)

          (while_statement)
          (for_statement)
          (with_statement)
          (try_statement)
          (match_statement)

          (elif_clause)
          (else_clause)
          (case_clause)

          (import_from_statement)
          (parameters)
          (argument_list)

          (parenthesized_expression)
          (generator_expression)
          (list_comprehension)
          (set_comprehension)
          (dictionary_comprehension)

          (tuple)
          (list)
          (set)
          (dictionary)

          (string)
        ] @fold (#set! fold.endAt endPosition))

        `);

        buffer.setText(dedent`
          def ab():
            print 'a'
            print 'b'

          def cd():
            print 'c'
            print 'd'
        `);

        let languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        editor.foldBufferRow(0);

        expect(getDisplayText(editor)).toBe(dedent`
          def ab():…

          def cd():
            print 'c'
            print 'd'
        `);
      });
    });

    it('folds code in injected languages', async () => {
      jasmine.useRealClock();
      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      await htmlGrammar.setQueryForTest('foldsQuery', `
        [(element) (script_element)] @fold
      `);

      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await jsGrammar.setQueryForTest('foldsQuery', `
        (template_string) @fold
        ((arguments) @fold
          (#set! fold.adjustEndColumn 0)
          (#set! fold.offsetEnd -1))
      `);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      atom.grammars.addGrammar(htmlGrammar);

      buffer.setText(
        `a = html \`
            <div>
              c\${def(
                1,
                2,
                3,
              )}e\${f}g
            </div>
          \`
        `
      );
      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: jsGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.foldBufferRow(2);
      expect(getDisplayText(editor)).toBe(
        `a = html \`
            <div>
              c\${def(…
              )}e\${f}g
            </div>
          \`
        `
      );

      editor.foldBufferRow(1);
      expect(getDisplayText(editor)).toBe(
        `a = html \`
            <div>…</div>
          \`
        `
      );

      editor.foldBufferRow(0);
      expect(getDisplayText(editor)).toBe(
        `a = html \`…\`
        `
      );
    });

    it('invalidates the fold cache for every row a range touches', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('a\nb\nc\nd\ne\nf\n');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      function invalidatedRowsFor(range) {
        languageMode.isFoldableCache = [false, false, false, false, false, false];
        languageMode.emitFoldUpdate(range);
        let rows = [];
        languageMode.isFoldableCache.forEach((value, row) => {
          if (value === undefined) { rows.push(row); }
        });
        return rows;
      }

      // Ends partway through a row.
      expect(invalidatedRowsFor(new TextBuffer.Range([1, 0], [3, 1]))).toEqual([1, 2, 3]);
      // Starts and ends on the same row.
      expect(invalidatedRowsFor(new TextBuffer.Range([2, 0], [2, 1]))).toEqual([2]);
      // Ends at the very start of a row, so it doesn't touch that row.
      expect(invalidatedRowsFor(new TextBuffer.Range([1, 0], [3, 0]))).toEqual([1, 2]);
    });

    // `isFoldableAtRow` fills its cache in chunks of 256 buffer rows, and
    // divided folds look for their `@fold.end` in windows of 256 rows.
    describe('when the buffer spans more than one fold cache chunk', () => {
      function lines(count, makeLine) {
        return Array.from({ length: count }, (_, i) => makeLine(i));
      }

      function foldableRowsBetween(languageMode, startRow, endRow) {
        let rows = [];
        for (let row = startRow; row < endRow; row++) {
          if (languageMode.isFoldableAtRow(row)) { rows.push(row); }
        }
        return rows;
      }

      it('finds the fold containing a point by looking up a chunk at a time', async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await grammar.setQueryForTest('foldsQuery', `
          (statement_block) @fold
        `);

        // An outer fold from row 10 to row 600, in the first and third chunks,
        // with an inner fold on rows 300–302 in the second chunk.
        buffer.setText([
          ...lines(10, i => `// ${i}`),
          'function a () {',
          ...lines(289, () => '  b();'),
          '  if (c) {',
          '    d();',
          '  }',
          ...lines(297, () => '  b();'),
          '}',
          ''
        ].join('\n'));

        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        expect(buffer.lineForRow(300)).toBe('  if (c) {');
        expect(buffer.lineForRow(600)).toBe('}');

        // Walking back from row 500 to row 10 takes one query for each of the
        // two chunks involved.
        const resolver = languageMode.rootLanguageLayer.foldResolver;
        resolver.reset();
        languageMode.isFoldableCache = [];
        spyOn(resolver, 'buildBoundaries').and.callThrough();
        const outerFold = languageMode.getFoldableRangeContainingPoint([500, 2]);
        expect(resolver.buildBoundaries.calls.count()).toBe(2);

        expect(outerFold).toEqual(languageMode.getFoldRangeForRow(10));
        const innerFold = languageMode.getFoldRangeForRow(300);
        expect(languageMode.getFoldableRangeContainingPoint([301, 4])).toEqual(innerFold);

        // The fold on a point's own row contains the point only when the point
        // is at the end of that row.
        expect(languageMode.getFoldableRangeContainingPoint([300, 10])).toEqual(innerFold);
        expect(languageMode.getFoldableRangeContainingPoint([300, 2])).toEqual(outerFold);

        expect(languageMode.getFoldableRangeContainingPoint([5, 0])).toBe(null);
      });

      it('reports foldability on both sides of a chunk boundary', async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await grammar.setQueryForTest('foldsQuery', `
          (statement_block) @fold
        `);

        // The outer fold starts on row 255 (the last row of the first chunk)
        // and the inner fold starts on row 256 (the first row of the second).
        buffer.setText([
          ...lines(255, i => `// ${i}`),
          'function a () {',
          '  if (b) {',
          '    c();',
          '  }',
          '}',
          ''
        ].join('\n'));

        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        languageMode.isFoldableCache = [];

        expect(foldableRowsBetween(languageMode, 0, 262)).toEqual([255, 256]);

        // Push both folds into the second chunk.
        buffer.insert([0, 0], '// new\n');
        await languageMode.atTransactionEnd();

        expect(foldableRowsBetween(languageMode, 0, 262)).toEqual([256, 257]);

        languageMode.isFoldableCache = [];
        expect(foldableRowsBetween(languageMode, 0, 262)).toEqual([256, 257]);
      });

      it('finds a @fold.end several windows away, even when nested folds straddle a window boundary', async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars, cGrammarPath, cConfig);

        await grammar.setQueryForTest('foldsQuery', `
          "#ifdef" @fold.start
          "#endif" @fold.end
        `);

        // The outer `#ifdef` on row 0 matches the `#endif` on row 600, three
        // windows away. The inner pair starts in the first window and ends on
        // row 256 — the first row of the second window and of the second
        // chunk.
        buffer.setText([
          '#ifdef A',
          ...lines(249, i => `int a${i};`),
          '#ifdef B',
          ...lines(5, i => `int b${i};`),
          '#endif',
          ...lines(343, i => `int c${i};`),
          '#endif',
          ''
        ].join('\n'));

        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        expect(buffer.lineForRow(250)).toBe('#ifdef B');
        expect(buffer.lineForRow(256)).toBe('#endif');
        expect(buffer.lineForRow(600)).toBe('#endif');

        languageMode.isFoldableCache = [];
        expect(foldableRowsBetween(languageMode, 0, 601)).toEqual([0, 250]);

        // A `@fold.end` at the start of a line ends the fold at the end of the
        // previous line.
        expect(languageMode.getFoldRangeForRow(0).end.row).toBe(599);
        expect(languageMode.getFoldRangeForRow(250).end.row).toBe(255);
      });

      it('reports foldability from injection layers outside of the first chunk', async () => {
        jasmine.useRealClock();
        const htmlGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          htmlGrammarPath,
          htmlConfig
        );

        await htmlGrammar.setQueryForTest('foldsQuery', `
          (element) @fold
        `);

        const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        await jsGrammar.setQueryForTest('foldsQuery', `
          (statement_block) @fold
        `);

        jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

        atom.grammars.addGrammar(htmlGrammar);

        // Only the HTML layer has a fold on row 301; only the JS layer has a
        // fold on row 304.
        buffer.setText([
          ...lines(300, i => `// ${i}`),
          'a = html`',
          '  <div>',
          '  </div>',
          '`;',
          'function b () {',
          '}',
          ''
        ].join('\n'));

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: jsGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });

        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        languageMode.isFoldableCache = [];

        expect(foldableRowsBetween(languageMode, 256, 307)).toEqual([301, 304]);
      });
    });
  });

  describe('HighlightIterator::seek(start, end)', () => {
    // `end` was historically a buffer row; as of `text-buffer` 16 it's a
    // buffer position. We support both.
    const JS_QUERY = scm`
      ["let"] @keyword
      (identifier) @variable
      (string) @string
    `;

    let languageMode;
    beforeEach(async () => {
      buffer.setText(dedent`
        let a = 'x';
        let b = 'y';
        let c = 'z';
      `);
      languageMode = await prepareTSLanguageMode(buffer, { jsQuery: JS_QUERY });
    });

    describe('when `end` is a row number', () => {
      it('reports boundaries through the end of that row and no further', () => {
        let { boundaries } = collectBoundaries(languageMode, new Point(0, 0), 1);
        expect(boundaries.some(b => b.position.row === 1)).toBe(true);
        expect(boundaries.some(b => b.position.isEqual([1, 11]))).toBe(true);
        expect(boundaries.every(b => b.position.row <= 1)).toBe(true);
      });

      it('treats row 0 as a row, not as an omitted argument', () => {
        let { boundaries } = collectBoundaries(languageMode, new Point(0, 0), 0);
        expect(boundaries.length).toBeGreaterThan(0);
        expect(boundaries.every(b => b.position.row === 0)).toBe(true);
      });
    });

    describe('when `end` is omitted', () => {
      it('reports boundaries through the end of the buffer', () => {
        let throughLastRow = collectBoundaries(languageMode, new Point(0, 0), 2);
        expect(throughLastRow.boundaries.some(b => b.position.row === 2)).toBe(true);
        expect(collectBoundaries(languageMode, new Point(0, 0))).toEqual(throughLastRow);
        expect(collectBoundaries(languageMode, new Point(0, 0), null)).toEqual(throughLastRow);
      });
    });

    describe('when `end` is a point', () => {
      it('behaves identically to a row number when the point is at the end of that row', () => {
        for (let start of [new Point(0, 0), new Point(1, 4)]) {
          for (let row = start.row; row <= 2; row++) {
            let end = new Point(row, buffer.lineLengthForRow(row));
            expect(collectBoundaries(languageMode, start, end))
              .toEqual(collectBoundaries(languageMode, start, row));
          }
        }
      });

      it('reports boundaries up to and including the point, and none after', () => {
        let start = new Point(0, 0);
        // The end of the `a` identifier.
        let end = new Point(0, 5);
        let result = collectBoundaries(languageMode, start, end);

        expect(result.boundaries.every(b => b.position.isLessThanOrEqual(end))).toBe(true);
        expect(
          result.boundaries.some(b => b.position.isEqual(end) && b.close.includes('variable'))
        ).toBe(true);
        expect(result).toEqual(
          boundariesThrough(collectBoundaries(languageMode, start, 0), end)
        );
      });

      it('accepts a point-like object', () => {
        expect(collectBoundaries(languageMode, new Point(0, 0), { row: 0, column: 5 }))
          .toEqual(collectBoundaries(languageMode, new Point(0, 0), new Point(0, 5)));
      });

      it('respects the point when deciding which injections contribute boundaries', async () => {
        buffer.setText('let r = /ab+c/;');
        languageMode = await prepareTSLanguageMode(buffer, {
          jsQuery: scm` (regex) @regex-outer `,
          regexQuery: scm` (pattern) @string.regexp `
        });
        // Wait for injections.
        await wait(100);
        expect(languageMode.getAllInjectionLayers().length).toBe(1);

        let start = new Point(0, 0);
        let full = collectBoundaries(languageMode, start, 0);
        let regexOpen = full.boundaries.find(b => b.open.includes('string.regexp'));
        // The pattern `ab+c` starts after `let r = /`.
        expect(regexOpen.position).toEqual(new Point(0, 9));

        // A point before the injection begins: nothing from the injection.
        let before = collectBoundaries(languageMode, start, new Point(0, 5));
        expect(
          before.boundaries.some(b => [...b.open, ...b.close].includes('string.regexp'))
        ).toBe(false);
        expect(before).toEqual(boundariesThrough(full, new Point(0, 5)));

        // A point inside the injection: it opens its scope, but doesn't close
        // it, and reports nothing past the point.
        let inside = collectBoundaries(languageMode, start, new Point(0, 11));
        expect(inside.boundaries.some(b => b.open.includes('string.regexp'))).toBe(true);
        expect(inside.boundaries.some(b => b.close.includes('string.regexp'))).toBe(false);
        expect(inside).toEqual(boundariesThrough(full, new Point(0, 11)));
      });
    });

    it('highlights lines of any length', async () => {
      // There used to be a 10,000-character limit beyond which no
      // highlighting would be applied to a line.
      let prefix = `let a = '${'x'.repeat(20000)}'; let `;
      buffer.setText(`${prefix}b = 1;`);
      await languageMode.atTransactionEnd();

      let column = prefix.length;
      expect(
        editor.scopeDescriptorForBufferPosition([0, column]).getScopesArray()
      ).toContain('variable');

      let { boundaries } = collectBoundaries(
        languageMode,
        new Point(0, column),
        new Point(0, column + 1)
      );
      expect(boundaries.some(b => b.open.includes('variable'))).toBe(true);
    });

    it('re-highlights the right rows when they move before the transaction ends', async () => {
      buffer.setText('let a;\n'.repeat(20));
      await languageMode.atTransactionEnd();
      languageMode.useAsyncParsing = true;

      // Hold onto the results of any parse until we're ready for them.
      let releaseParse;
      let parseReleased = new Promise(resolve => releaseParse = resolve);
      let originalParseAsync = languageMode.parseAsync;
      spyOn(languageMode, 'parseAsync').and.callFake(function (...args) {
        let result = originalParseAsync.apply(this, args);
        return parseReleased.then(() => result);
      });

      // Dirty the tree, then highlight rows 10 and 11 while it's still dirty.
      buffer.insert([10, 5], 'b');
      expect(languageMode.rootLanguageLayer.tree.rootNode.hasChanges).toBe(true);
      languageMode.buildHighlightIterator().seek(
        new Point(10, 0),
        new Point(12, 0)
      );

      // Move those rows down before the transaction ends.
      buffer.insert([0, 0], '\n'.repeat(5));

      let ranges = [];
      languageMode.onDidChangeHighlighting(range => ranges.push(range));

      releaseParse();
      await languageMode.atTransactionEnd();
      await wait(0);

      let movedRange = new Range([15, 0], [17, 0]);
      expect(ranges.some(range => range.containsRange(movedRange))).toBe(true);
    });
  });

  describe('.scopeDescriptorForPosition', () => {
    it('returns a scope descriptor representing the given position in the syntax tree', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (property_identifier) @property.name
        (comment) @comment.block
      `);

      buffer.setText('foo({bar: baz});');

      let languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(
        editor
          .scopeDescriptorForBufferPosition([0, 'foo({b'.length])
          .getScopesArray()
      ).toEqual(['source.js', 'property.name']);
      expect(
        editor
          .scopeDescriptorForBufferPosition([0, 'foo({'.length])
          .getScopesArray()
      ).toEqual(['source.js', 'property.name']);

      // Drive-by test for .tokenForPosition()
      const token = editor.tokenForBufferPosition([0, 'foo({b'.length]);
      expect(token.value).toBe('bar');
      expect(token.scopes).toEqual(['source.js', 'property.name']);

      buffer.setText('// baz\n');

      // Adjust position when at end of line

      languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(
        editor
          .scopeDescriptorForBufferPosition([0, '// baz'.length])
          .getScopesArray()
      ).toEqual(['source.js', 'comment.block']);
    });

    it('includes nodes in injected syntax trees', async () => {
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await jsGrammar.setQueryForTest('highlightsQuery', `
        (template_string) @string.quoted
        (property_identifier) @property.name
      `);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      await htmlGrammar.setQueryForTest('highlightsQuery', `
        (script_element) @script.tag
      `);
      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      buffer.setText(`
        <div>
          <script>
            html \`
              <span>\${person.name}</span>
            \`
          </script>
        </div>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      const position = buffer.findSync('name').start;
      expect(
        languageMode
          .scopeDescriptorForPosition(position)
          .getScopesArray()
      ).toEqual([
        'text.html.basic',
        'script.tag',
        'source.js',
        'string.quoted',
        'property.name'
      ]);
    });

    it('reports scopes correctly at boundaries where more than one layer adds a scope', async () => {
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await jsGrammar.setQueryForTest('highlightsQuery', `
        (template_string) @string.quoted
        ((template_string) @string-insides
          (#set! adjust.startAfterFirstMatchOf "^\`")
          (#set! adjust.endBeforeFirstMatchOf "\`$"))
        "\`" @punctuation
        (property_identifier) @property.name
      `);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      await htmlGrammar.setQueryForTest('highlightsQuery', `
        (start_tag) @tag
      `);
      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      buffer.setText(dedent`
        html\`<span>\${person.name}</span>\`
      `);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: jsGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      const position = buffer.findSync('html`').end;
      expect(
        languageMode
          .scopeDescriptorForPosition(position)
          .getScopesArray()
      ).toEqual([
        'source.js',
        'string.quoted',
        'string-insides',
        'text.html.basic',
        'tag'
      ]);
    });

    it('includes the root scope name even when the given position is in trailing whitespace at EOF', async () => {
      buffer.setText('a; ');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (property_identifier) @property.name
        `
      });

      expect(
        editor.scopeDescriptorForBufferPosition([0, 3]).getScopesArray()
      ).toEqual(['source.js']);
    });

    it('works when the given position is between tokens', async () => {
      buffer.setText('a  // b');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (comment) @comment.block
        `
      });

      expect(
        editor.scopeDescriptorForBufferPosition([0, 2]).getScopesArray()
      ).toEqual(['source.js']);
      expect(
        editor.scopeDescriptorForBufferPosition([0, 3]).getScopesArray()
      ).toEqual(['source.js', 'comment.block']);
    });

    it('works when a scope range has been adjusted', async () => {
      buffer.setText('\n/* lorem ipsum dolor sit amet */');

      const languageMode = await prepareTSLanguageMode(buffer, {
        jsQuery: `
          (comment) @comment.block
          ((comment) @punctuation.definition.comment.begin
            (#set! adjust.startAndEndAroundFirstMatchOf "^/\\\\*"))
        `
      });

      expect(
        editor.scopeDescriptorForBufferPosition([1, 0]).getScopesArray()
      ).toEqual(['source.js', 'comment.block', 'punctuation.definition.comment.begin']);
      expect(
        editor.scopeDescriptorForBufferPosition([1, 1]).getScopesArray()
      ).toEqual(['source.js', 'comment.block', 'punctuation.definition.comment.begin']);
      expect(
        editor.scopeDescriptorForBufferPosition([1, 2]).getScopesArray()
      ).toEqual(['source.js', 'comment.block']);
    });

    it('ignores a parent\'s scopes if an injection layer sets `coverShallowerScopes`', async () => {
      buffer.setText(dedent`
        let foo = /patt.lor?em.ern/;
      `);
      const languageMode = await prepareTSLanguageMode(buffer, {
        includeChildren: true,
        coverShallowerScopes: true,
        regexQuery: `
          (pattern) @string.regexp
          (optional "?" @keyword.operator.optional)
        `,
        jsQuery: `
          ((regex) @gadfly
            (#set! adjust.startAndEndAroundFirstMatchOf "lor\\\\?em"))
          (regex) @regex-outer
          (regex_pattern) @regex-inner
        `
      })
      // Wait for injections.
      await wait(100);

      let injectionLayers = languageMode.getAllInjectionLayers();
      expect(injectionLayers.length).toBe(1);

      let descriptor = languageMode.scopeDescriptorForPosition(new Point(0, 19));
      let scopes = descriptor.getScopesArray();
      expect(scopes.includes('gadfly')).toBe(false);
      expect(scopes.includes('regex-outer')).toBe(true);
      expect(scopes.includes('regex-inner')).toBe(false);
    });

    it('ignores an empty scope map from an earlier layer without a tree', async () => {
      const languageMode = await prepareTSLanguageMode(buffer, {
        includeChildren: true,
        coverShallowerScopes: true,
        regexQuery: ` (pattern) @string.regexp `,
        jsQuery: ` (regex) @regex-outer (regex_pattern) @regex-inner `
      })

      buffer.setText('let foo = /pattern/;');
      // Wait for all trees to be clean, including the injection layer's.
      await languageMode.atTransactionEnd();

      const rootLayer = languageMode.rootLanguageLayer;
      const rootTree = rootLayer.tree;
      rootLayer.tree = null;

      try {
        const rootIterator = rootLayer.buildHighlightIterator();
        const [hasBoundaries, openScopes] = rootIterator.seek(
          new Point(0, 15),
          buffer.clipPosition(new Point(0, Infinity))
        );
        expect(hasBoundaries).toBe(false);
        expect(openScopes.size).toBe(0);

        let scopes = languageMode
          .scopeDescriptorForPosition(new Point(0, 15))
          .getScopesArray();
        // With the root tree gone, only the injection layer contributes
        // scopes; this fails if the injection layer was never built.
        expect(scopes).toContain('string.regexp');
        expect(scopes).not.toContain('regex-outer');
      } finally {
        rootLayer.tree = rootTree;
      }
    });

    it('arranges scopes in the proper order when scopes from several layers were already open at a given point', async () => {
      buffer.setText(dedent`
        let foo = /patt.lor?em.ern/;
      `);

      const languageMode = await prepareTSLanguageMode(buffer, {
        includeChildren: true,
        regexQuery: `
          (pattern) @string.regexp
        `,
        jsQuery: `
          ((regex_pattern) @gadfly
            (#set! adjust.startAndEndAroundFirstMatchOf "lor\\\\?em"))
          (regex) @regex-outer
          (regex_pattern) @regex-inner
        `
      });
      // Wait for injections.
      await wait(100);

      let injectionLayers = languageMode.getAllInjectionLayers();
      expect(injectionLayers.length).toBe(1);

      let descriptor = languageMode.scopeDescriptorForPosition(new Point(0, 19));
      let scopes = descriptor.getScopesArray();
      expect(scopes).toEqual([
        "source.js",
        "regex-outer",
        "regex-inner",
        "string.regexp",
        "gadfly"
      ]);
    });

  });

  describe('.syntaxTreeScopeDescriptorForPosition', () => {
    it('returns a scope descriptor representing the given position in the syntax tree', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      buffer.setText('foo({bar: baz});');

      let languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(
        editor
          .syntaxTreeScopeDescriptorForBufferPosition([0, 6])
          .getScopesArray()
      ).toEqual([
        'source.js',
        'program',
        'expression_statement',
        'call_expression',
        'arguments',
        'object',
        'pair',
        'property_identifier'
      ]);

      languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setText('//bar\n');
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await languageMode.nextTransaction;

      expect(
        editor
          .syntaxTreeScopeDescriptorForBufferPosition([0, 5])
          .getScopesArray()
      ).toEqual(['source.js', 'program', 'comment']);
    });

    it('includes nodes in injected syntax trees', async () => {
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      buffer.setText(`
        <div>
          <script>
            html \`
              <span>\${person.name}</span>
            \`
          </script>
        </div>
      `);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      const position = buffer.findSync('name').start;
      expect(
        editor
          .syntaxTreeScopeDescriptorForBufferPosition(position)
          .getScopesArray()
      ).toEqual([
        'text.html.basic',
        'document',
        'element',
        'script_element',
        'raw_text',
        'program',
        'expression_statement',
        'call_expression',
        'template_string',
        'document',
        'element',
        'template_substitution',
        'member_expression',
        'property_identifier'
      ]);
    });
  });

  describe('.bufferRangeForScopeAtPosition(selector?, position)', () => {
    describe('when selector = null', () => {
      it('returns the range of the smallest node at position', async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        buffer.setText('foo({bar: baz});');

        let languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        expect(editor.bufferRangeForScopeAtPosition(null, [0, 6])).toEqual([
          [0, 5],
          [0, 8]
        ]);
        expect(editor.bufferRangeForScopeAtPosition(null, [0, 8])).toEqual([
          [0, 8],
          [0, 9]
        ]);
      });

      it('includes nodes in injected syntax trees', async () => {
        const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

        await jsGrammar.setQueryForTest('highlightsQuery', `
          (property_identifier) @property
        `);

        const htmlGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          htmlGrammarPath,
          htmlConfig
        );

        htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText(`
          <div>
            <script>
              html \`
                <span>\${person.name}</span>
              \`
            </script>
          </div>
        `);

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: htmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        const nameProperty = buffer.findSync('name');
        const { start } = nameProperty;
        const position = {
          ...start,
          column: start.column + 2
        };
        expect(
          languageMode.bufferRangeForScopeAtPosition(null, position)
        ).toEqual(nameProperty);
      });
    });

    describe('with a selector', () => {
      it('returns the range of the smallest matching node at position', async () => {
        buffer.setText('a(`${b({ccc: ddd})} eee`);');

        const languageMode = await prepareTSLanguageMode(buffer, {
          jsQuery: `
            (property_identifier) @variable.other.object.property
            (template_string) @string.quoted.template
          `
        });

        expect(
          editor.bufferRangeForScopeAtPosition('.variable.property', [0, 9])
        ).toEqual([[0, 8], [0, 11]]);
        expect(
          editor.bufferRangeForScopeAtPosition('.string.quoted', [0, 6])
        ).toEqual([[0, 2], [0, 24]]);
      });

      it('includes nodes in injected syntax trees', async () => {
        const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
        jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);
        await jsGrammar.setQueryForTest('highlightsQuery', `
          (property_identifier) @variable.other.object.property
        `);

        const htmlGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          htmlGrammarPath,
          htmlConfig
        );

        htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);
        await htmlGrammar.setQueryForTest('highlightsQuery', `
          (element) @meta.element.html
        `);

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText(`
          <div>
            <script>
              html \`
                <span>\${person.name}</span>
              \`
            </script>
          </div>
        `);

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: htmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        const nameProperty = buffer.findSync('name');
        const { start } = nameProperty;
        const position = Object.assign({}, start, { column: start.column + 2 });
        expect(
          languageMode.bufferRangeForScopeAtPosition(
            '.object.property',
            position
          )
        ).toEqual(nameProperty);
        expect(
          languageMode.bufferRangeForScopeAtPosition(
            '.meta.element.html',
            position
          )
        ).toEqual(buffer.findSync('<span>\\${person\\.name}</span>'));
      });

      it('reports results correctly when scope ranges have been adjusted', async () => {
        buffer.setText(dedent`
          let foo = /patt?ern/;
          /* this is a block comment */
        `);

        const languageMode = await prepareTSLanguageMode(buffer, {
          jsQuery: `
            ((regex) @keyword.operator.optional
              (#set! adjust.startAndEndAroundFirstMatchOf "\\\\?"))
            (regex) @string.regexp.js
            ((comment) @comment.block.js)
            ((comment) @punctuation.definition.comment.begin.js
              (#set! adjust.endAfterFirstMatchOf "^/\\\\*"))
          `
        });

        let range = languageMode.bufferRangeForScopeAtPosition('keyword', new Point(0, 15));
        expect(range.toString()).toBe(`[(0, 15) - (0, 16)]`);

        range = languageMode.bufferRangeForScopeAtPosition('punctuation', new Point(1, 0));
        expect(range.toString()).toBe(`[(1, 0) - (1, 2)]`);

        range = languageMode.bufferRangeForScopeAtPosition('comment.block', new Point(1, 0));
        expect(range.toString()).toBe(`[(1, 0) - (1, 29)]`);
      });

      it('ignores scopes that are not present because they are covered by a deeper layer', async () => {
        // A similar test to the one above, except now we expect not to see the
        // scope because it's being covered by the injection layer.
        buffer.setText(dedent`
          let foo = /patt?ern/;
        `);

        const languageMode = await prepareTSLanguageMode(buffer, {
          coverShallowerScopes: true,
          regexQuery: `
            (pattern) @string.regexp
          `,
          jsQuery: `
            ((regex) @keyword.operator.optional
              (#set! adjust.startAndEndAroundFirstMatchOf "\\\\?"))
            ((regex_pattern) @string.regexp.js)
          `
        });
        await wait(100);

        let point = new Point(0, 15);
        let range = languageMode.bufferRangeForScopeAtPosition('keyword', point);
        expect(range).toBe(undefined);
      });

      it('accepts node-matching functions as selectors', async () => {
        const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

        jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

        await jsGrammar.setQueryForTest('highlightsQuery', ';');

        const htmlGrammar = new WASMTreeSitterGrammar(
          atom.grammars,
          htmlGrammarPath,
          htmlConfig
        );

        htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);
        await htmlGrammar.setQueryForTest('highlightsQuery', ';');

        atom.grammars.addGrammar(jsGrammar);
        atom.grammars.addGrammar(htmlGrammar);

        buffer.setText(`
          <div>
            <script>
              html \`
                <span>\${person.name}</span>
              \`
            </script>
          </div>
        `);

        const languageMode = new WASMTreeSitterLanguageMode({
          grammar: htmlGrammar,
          buffer,
          config: atom.config,
          grammars: atom.grammars
        });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        const nameProperty = buffer.findSync('name');
        const { start } = nameProperty;
        const position = Object.assign({}, start, { column: start.column + 2 });
        const templateStringInCallExpression = node =>
          node.type === 'template_string' &&
          node.parent.type === 'call_expression';
        expect(
          languageMode.bufferRangeForScopeAtPosition(
            templateStringInCallExpression,
            position
          )
        ).toEqual([[3, 19], [5, 15]]);
      });
    });
  });

  describe('.getSyntaxNodeAtPosition(position, where?)', () => {
    it('returns the range of the smallest matching node at position', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      buffer.setText('foo(bar({x: 2}));');
      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      expect(
        languageMode.getSyntaxNodeAtPosition([0, 6]).range
      ).toEqual(
        buffer.findSync('bar')
      );

      const findFoo = node => (
        node.type === 'call_expression' &&
        node.firstChild.text === 'foo'
      );

      expect(
        languageMode.getSyntaxNodeAtPosition([0, 6], findFoo).range
      ).toEqual([[0, 0], [0, buffer.getText().length - 1]]);
    });
  });

  describe('.commentStringsForPosition(position)', () => {
    beforeEach(() => {
      atom.config.unset('editor.commentDelimiters', { scopeSelector: '.source.js' });
      atom.config.unset('editor.commentStart',      { scopeSelector: '.source.js' });
      atom.config.unset('editor.commentEnd',        { scopeSelector: '.source.js' });
      atom.config.unset('editor.commentDelimiters', { scopeSelector: '.text.html.basic' });
      atom.config.unset('editor.commentStart',      { scopeSelector: '.text.html.basic' });
      atom.config.unset('editor.commentEnd',        { scopeSelector: '.text.html.basic' });
    });

    it('returns the correct comment strings for nested languages', async () => {
      jasmine.useRealClock();
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      atom.config.set(
        'editor.commentDelimiters',
        {
          line: '//',
          block: ['/*', '*/']
        },
        { scopeSelector: '.source.js' }
      );

      atom.config.set(
        'editor.commentStart',
        '//',
        { scopeSelector: '.source.js' }
      );


      atom.config.set(
        'editor.commentDelimiters',
        {
          block: ['<!--', '-->']
        },
        { scopeSelector: '.text.html.basic' }
      );

      atom.config.set(
        'editor.commentStart',
        '<!--',
        { scopeSelector: '.text.html.basic' }
      );

      atom.config.set(
        'editor.commentEnd',
        '-->',
        { scopeSelector: '.text.html.basic' }
      );

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      buffer.setText(
        `
<div>hi</div>
<script>
  const node = document.getElementById('some-id');
  node.innerHTML = html \`
    <span>bye</span>
  \`
</script>
      `.trim()
      );

      const htmlCommentStrings = {
        commentStartString: '<!--',
        commentEndString: '-->',
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      };
      const jsCommentStrings = {
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: '//',
          block: ['/*', '*/']
        }
      };

      // Needs a short delay to allow injection grammars to be loaded.
      await languageMode.nextTransaction;

      expect(languageMode.commentStringsForPosition(new Point(0, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(1, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(2, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(3, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(4, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(5, 0))).toEqual({
        // This is the curveball. Original position is inside the HTML, so
        // that's what the delimiters will be. But `commentStartString` will be
        // `// ` because it looks up the scope of the first non-whitespace
        // content on the row.
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      });
      expect(languageMode.commentStringsForPosition(new Point(6, 0))).toEqual(
        htmlCommentStrings
      );
    });

    it('uses grammar comment settings when config data is missing', async () => {
      jasmine.useRealClock();
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      buffer.setText(
        `
<div>hi</div>
<script>
  const node = document.getElementById('some-id');
  node.innerHTML = html \`
    <span>bye</span>
  \`
</script>
      `.trim()
      );

      const htmlCommentStrings = {
        commentStartString: '<!--',
        commentEndString: '-->',
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      };
      const jsCommentStrings = {
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: '//',
          block: ['/*', '*/']
        }
      };

      // Needs a short delay to allow injection grammars to be loaded.
      await languageMode.nextTransaction;

      expect(languageMode.commentStringsForPosition(new Point(0, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(1, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(2, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(3, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(4, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(5, 0))).toEqual({
        // This is the curveball. Original position is inside the HTML, so
        // that's what the delimiters will be. But `commentStartString` will be
        // `// ` because it looks up the scope of the first non-whitespace
        // content on the row.
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      });
      expect(languageMode.commentStringsForPosition(new Point(6, 0))).toEqual(
        htmlCommentStrings
      );
    });

    it('constructs the right comment settings when grammar data is missing', async () => {
      jasmine.useRealClock();
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );

      spyOn(jsGrammar, 'getCommentDelimiters').and.returnValue({ line: undefined, block: undefined });
      spyOn(htmlGrammar, 'getCommentDelimiters').and.returnValue({ line: undefined, block: undefined });

      atom.config.set(
        'editor.commentDelimiters',
        {
          line: '//',
          block: ['/*', '*/']
        },
        { scopeSelector: '.source.js' }
      );

      atom.config.set(
        'editor.commentDelimiters',
        {
          block: ['<!--', '-->']
        },
        { scopeSelector: '.text.html.basic' }
      );

      htmlGrammar.addInjectionPoint(SCRIPT_TAG_INJECTION_POINT);

      atom.grammars.addGrammar(jsGrammar);
      atom.grammars.addGrammar(htmlGrammar);

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: htmlGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      buffer.setText(
        `
<div>hi</div>
<script>
  const node = document.getElementById('some-id');
  node.innerHTML = html \`
    <span>bye</span>
  \`
</script>
      `.trim()
      );

      const htmlCommentStrings = {
        commentStartString: '<!--',
        commentEndString: '-->',
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      };
      const jsCommentStrings = {
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: '//',
          block: ['/*', '*/']
        }
      };

      // Needs a short delay to allow injection grammars to be loaded.
      await languageMode.nextTransaction;

      expect(languageMode.commentStringsForPosition(new Point(0, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(1, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(2, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(3, 0))).toEqual(
        jsCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(4, 0))).toEqual(
        htmlCommentStrings
      );
      expect(languageMode.commentStringsForPosition(new Point(5, 0))).toEqual({
        // This is the curveball. Original position is inside the HTML, so
        // that's what the delimiters will be. But `commentStartString` will be
        // `// ` because it looks up the scope of the first non-whitespace
        // content on the row.
        commentStartString: '//',
        commentEndString: undefined,
        commentDelimiters: {
          line: undefined,
          block: ['<!--', '-->']
        }
      });
      expect(languageMode.commentStringsForPosition(new Point(6, 0))).toEqual(
        htmlCommentStrings
      );
    });

  });

  describe('TextEditor.selectLargerSyntaxNode and .selectSmallerSyntaxNode', () => {
    it('expands and contracts the selection based on the syntax tree', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (program) @source
      `);

      buffer.setText(dedent`
        function a (b, c, d) {
          eee.f()
          g()
        }
      `);

      let languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.setCursorBufferPosition([1, 3]);
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee.f');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee.f()');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('{\n  eee.f()\n  g()\n}');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe(
        'function a (b, c, d) {\n  eee.f()\n  g()\n}'
      );

      editor.selectSmallerSyntaxNode();
      expect(editor.getSelectedText()).toBe('{\n  eee.f()\n  g()\n}');
      editor.selectSmallerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee.f()');
      editor.selectSmallerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee.f');
      editor.selectSmallerSyntaxNode();
      expect(editor.getSelectedText()).toBe('eee');
      editor.selectSmallerSyntaxNode();
      expect(editor.getSelectedBufferRange()).toEqual([[1, 3], [1, 3]]);
    });

    it('handles injected languages', async () => {
      const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await jsGrammar.setQueryForTest('highlightsQuery', `
        (property_identifier) @property
        (call_expression (identifier) @function)
        (template_string) @string
        (template_substitution
          ["\${" "}"] @interpolation)
      `);

      jsGrammar.addInjectionPoint(HTML_TEMPLATE_LITERAL_INJECTION_POINT);

      const htmlGrammar = new WASMTreeSitterGrammar(
        atom.grammars,
        htmlGrammarPath,
        htmlConfig
      );
      await htmlGrammar.setQueryForTest('highlightsQuery', `
        (document) @html
        (tag_name) @tag
        (attribute_name) @attr
      `);

      atom.grammars.addGrammar(htmlGrammar);

      buffer.setText('a = html ` <b>c${def()}e${f}g</b> `');
      const languageMode = new WASMTreeSitterLanguageMode({
        grammar: jsGrammar,
        buffer,
        config: atom.config,
        grammars: atom.grammars
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.setCursorBufferPosition({
        row: 0,
        column: buffer.getText().indexOf('ef()')
      });
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('def');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('def()');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('${def()}');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('c${def()}e${f}g');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('<b>c${def()}e${f}g</b>');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('<b>c${def()}e${f}g</b> ');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('` <b>c${def()}e${f}g</b> `');
      editor.selectLargerSyntaxNode();
      expect(editor.getSelectedText()).toBe('html ` <b>c${def()}e${f}g</b> `');
    });
  });

  describe('.tokenizedLineForRow(row)', () => {
    it('returns a shimmed TokenizedLine with tokens', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('highlightsQuery', `
        (program) @source

        (call_expression
          (member_expression
            (property_identifier) @method)
            (#set! capture.final true))

        (call_expression
            (identifier) @function
            (#set! capture.final true))

        ((property_identifier) @property
          (#set! capture.final true))
        (identifier) @variable
      `);

      buffer.setText('aa.bbb = cc(d.eee());\n\n    \n  b');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let streamlinedTokenizedRows = [];
      for (let i = 0; i < 4; i++) {
        let tokenizedRow = languageMode.tokenizedLineForRow(i).tokens;
        for (let { scopes } of tokenizedRow) {
          if (scopes[0] === 'source.js') {
            scopes.shift();
          }
        }
        streamlinedTokenizedRows.push(tokenizedRow);
      }

      expect(streamlinedTokenizedRows[0]).toEqual([
        { value: 'aa', scopes: ['source', 'variable'] },
        { value: '.', scopes: ['source'] },
        { value: 'bbb', scopes: ['source', 'property'] },
        { value: ' = ', scopes: ['source'] },
        { value: 'cc', scopes: ['source', 'function'] },
        { value: '(', scopes: ['source'] },
        { value: 'd', scopes: ['source', 'variable'] },
        { value: '.', scopes: ['source'] },
        { value: 'eee', scopes: ['source', 'method'] },
        { value: '());', scopes: ['source'] }
      ]);
      expect(streamlinedTokenizedRows[1]).toEqual([]);
      expect(streamlinedTokenizedRows[2]).toEqual([
        { value: '    ', scopes: ['source'] }
      ]);
      expect(streamlinedTokenizedRows[3]).toEqual([
        { value: '  ', scopes: ['source'] },
        { value: 'b', scopes: ['source', 'variable'] }
      ]);
    });
  });

  describe('indentation', () => {
    beforeEach(async () => {
      await atom.packages.activatePackage('whitespace');
      atom.config.set('whitespace.removeTrailingWhitespace', false);
    });

    it('interprets @indent and @dedent captures', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', `
        "if" @indent
        "else" @dedent
      `);

      const originalText = 'if (foo)';
      buffer.setText(originalText);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.setCursorBufferPosition([0, 8]);
      editor.insertText('\n', { autoIndent: true, autoIndentNewline: true });
      await new Promise(process.nextTick);

      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(1, 2)');

      editor.insertText(
        'console.log("bar");\n',
        { autoIndent: true, autoIndentNewline: true }
      );

      editor.insertText('else', { autoIndent: true });
      await new Promise(process.nextTick);

      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 4)');

      editor.undo();
      editor.undo();

      expect(buffer.getText()).toEqual(originalText);
    });

    it('allows @dedents to cancel out @indents when appropriate', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', scm`
        "{" @indent
        "}" @dedent
      `);

      buffer.setText('if (foo) { bar(); }');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      // await wait(0);

      editor.setCursorBufferPosition([0, 19]);
      editor.insertText('\n', { autoIndentNewline: true });
      await wait(0);
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(1, 0)');

      // a } that comes before a { should not cancel it out.
      buffer.setText('} else if (foo) {');
      editor.setCursorBufferPosition([0, 17]);
      await wait(0);
      editor.insertText('\n', { autoIndent: true, autoIndentNewline: true });
      await wait(0);

      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(1, 2)');
    });

    it('allows @dedent.next to decrease the indent of the next line before any typing takes place', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      // Pretend we're in a universe where lines after comments should be
      // dedented.
      await grammar.setQueryForTest('indentsQuery', scm`
        (comment) @dedent.next
      `);

      buffer.setText('  // lorem ipsum');

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.setCursorBufferPosition([0, 14]);
      editor.insertText('\n', { autoIndentNewline: true });
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(1, 0)');
    });

    it('allows @match.next to decrease the indent of the next line before any typing takes place', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      // When the comparison row contains the end of a lexical declaration, we
      // want the next line to match the indentation of whichever line _began_
      // that lexical declaration. (But for this test we'll add an offset of 1
      // so we can be sure we're not just defaulting to column 0 for some other
      // reason.)
      await grammar.setQueryForTest('indentsQuery', scm`
        ((lexical_declaration) @match.next
          (#is? indent.matchesComparisonRow endPosition)
          (#set! indent.match startPosition)
          (#set! indent.offset 1)
        )
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      buffer.setText(dedent`
        let foo = longMethodWithArguments(1, 2, 3, 4, 5,
                    6, 7, 8);
      `);

      await languageMode.atTransactionEnd();

      editor.setCursorBufferPosition([1, 21]);
      editor.insertText('\n', { autoIndentNewline: true });
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 2)');
    });

    it('resolves @match captures', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', scm`
        (template_string
          "\`" @match
          (#is? test.last true)
          (#set! indent.matchIndentOf parent.firstChild.startPosition))
      `);

      buffer.setText(dedent`
        \`
                  this is a ridiculous amount of indentation
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.setCursorBufferPosition([1, 52]);
      editor.getLastCursor().moveToEndOfLine();
      editor.insertText('\n', { autoDecreaseIndent: true, autoIndentNewline: true });
      await wait(0);
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 10)');

      editor.insertText('`', { autoIndent: true, autoDecreaseIndent: true });
      await wait(0);
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 1)');
    });

    it('prefers a @match capture even if a @dedent matches first', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', scm`
        (template_string
          "\`" @dedent @match
          (#is? test.last true)
          (#set! indent.match parent.firstChild.startPosition))
      `);

      buffer.setText(dedent`
        \`
                  this is a ridiculous amount of indentation
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.setCursorBufferPosition([1, 52]);
      editor.getLastCursor().moveToEndOfLine();
      editor.insertText('\n', { autoDecreaseIndent: true, autoIndentNewline: true });
      await wait(0);
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 10)');

      editor.insertText('`', { autoIndent: true, autoDecreaseIndent: true });
      await wait(0);
      expect(
        editor.getLastCursor().getBufferPosition().toString()
      ).toEqual('(2, 1)');
    });

    it('adjusts correctly when text is pasted', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let textToPaste = `// this is a comment\n// and this is another`;
      buffer.setText(textToPaste);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });

      // Don't rely on this method to give us an accurate answer.
      spyOn(
        languageMode,
        'suggestedIndentForLineAtBufferRow'
      ).and.returnValue(9);

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.selectAll();
      editor.cutSelectedText();

      let emptyClassText = dedent`
        class Example {

        }
      `;

      buffer.setText(emptyClassText);
      await wait(0);

      editor.setCursorBufferPosition([1, 2]);
      editor.pasteText({ autoIndent: true });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `  // this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `  // and this is another`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('skips trying to insert at the correct indentation level when "paste without formatting" is invoked', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let textToPaste = `// this is a comment\n  // and this is another`;
      buffer.setText(textToPaste);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.selectAll();
      editor.cutSelectedText();

      let emptyClassText = dedent`
        class Example {

        }
      `;

      buffer.setText(emptyClassText);
      await wait(0);

      editor.setCursorBufferPosition([1, 0]);
      // These are the same options used by the
      // `editor:paste-without-reformatting` command.
      editor.pasteText({
        normalizeLineEndings: false,
        autoIndent: false,
        preserveTrailingLineIndentation: true
      });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `// this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `  // and this is another`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });


    it('preserves relative indentation across pasted text', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let textToPaste = `// this is a comment\n  // and this is another`;
      buffer.setText(textToPaste);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.selectAll();
      editor.cutSelectedText();

      let emptyClassText = dedent`
        class Example {

        }
      `;

      buffer.setText(emptyClassText);
      await wait(0);

      editor.setCursorBufferPosition([1, 0]);
      editor.pasteText({ autoIndent: true });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `  // this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `    // and this is another`
      );

      expect(editor.lineTextForBufferRow(3)).toEqual(
        `}`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('preserves relative indentation across pasted text (when the pasted text ends in a newline)', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let textToPaste = `// this is a comment\n  // and this is another\n`;
      buffer.setText(textToPaste);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.selectAll();
      editor.cutSelectedText();

      let emptyClassText = dedent`
        class Example {
        }
      `;

      buffer.setText(emptyClassText);
      await wait(0);

      editor.setCursorBufferPosition([1, 0]);
      editor.pasteText({ autoIndent: true });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `  // this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `    // and this is another`
      );

      expect(editor.lineTextForBufferRow(3)).toEqual(
        `}`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('auto-indents correctly if any change in a transaction wants auto-indentation', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      editor.updateAutoIndent(true);

      // Pretend we're in a universe where a line comment should cause the next
      // line to be indented, but only in a class body.
      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
        ((comment) @indent
          (#is? test.descendantOfType class_body))
      `);

      let emptyClassText = dedent`
        class Example {

        }
      `;

      buffer.setText(emptyClassText);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      // Force this test to use async indent in all cases.
      languageMode.transactionReparseBudgetMs = 0;
      languageMode.currentTransactionReparseBudgetMs = 0;
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      spyOn(languageMode, 'suggestedIndentForBufferRows').and.callThrough();

      editor.setCursorBufferPosition([0, 15]);
      editor.transact(() => {
        // This is a transaction in which each indentation decision is
        // contingent on the previous indentation decisions that have been
        // made. But in async indent mode, we cannot make any indentation
        // suggestions until the end of the transaction.
        //
        // Still, in some scenarios, this will be OK. Either we can make each
        // of these indentation decisions in order once the transaction is
        // done, or we can give up and auto-indent the whole range covered by
        // the transaction when we're done.
        //
        // This is an imperfect heuristic and won't produce good results in
        // many cases, which is why we flip to async indent reluctantly and
        // only in certain scenarios. But it's better than committing to N
        // re-parses (where N equals the number of indentation suggestions
        // we're asked to make during a given transaction) no matter how high N
        // may be. And it's also better than performing no indentation at all
        // in these cases.
        editor.insertNewline();
        editor.insertText('// this is a comment', { autoIndent: true, autoDecreaseIndent: true });
        editor.insertNewline();
        editor.insertText('// and this is another', { autoIndent: true, autoDecreaseIndent: true });
        editor.insertNewline();
      });

      await wait(0);

      expect(
        languageMode.suggestedIndentForBufferRows
      ).toHaveBeenCalled();

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `  // this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `    // and this is another`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('does not auto-indent if no change in a transaction wants auto-indentation', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      // Pretend we're in a universe where a line comment should cause the next
      // line to be indented, but only in a class body.
      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
        ((comment) @indent
          (#is? test.descendantOfType class_body))
      `);

      let emptyClassText = dedent`
        class Example {

        }
      `;

      buffer.setText(emptyClassText);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.setCursorBufferPosition([1, 0]);
      editor.transact(() => {
        editor.insertText('// this is a comment', { autoIndent: false });
        editor.insertNewline();
        editor.insertText('// and this is another', { autoIndent: false });
        editor.insertNewline();
      });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `// this is a comment`
      );

      expect(editor.lineTextForBufferRow(2)).toEqual(
        `// and this is another`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('auto-dedents exactly once and not after each new insertion on a line', async () => {
      jasmine.useRealClock();
      editor.updateAutoIndent(true);
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let emptyClassText = dedent`
        class Example {
          if (foo) {

        }
      `;

      buffer.setText(emptyClassText);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);
      editor.setCursorBufferPosition([2, 0]);
      editor.insertText('    ');
      await wait(0);
      editor.insertText('}', { autoIndent: true });

      await languageMode.atTransactionEnd();
      await wait(0);
      expect(editor.lineTextForBufferRow(2)).toEqual(`  }`);

      editor.indentSelectedRows();
      editor.insertText(' ', { autoIndent: true });
      await languageMode.atTransactionEnd();
      expect(editor.lineTextForBufferRow(2)).toEqual(`    } `);
    });

    it('does not parse synchronously to hint a dedent while the initial parse is in progress', async () => {
      jasmine.useRealClock();
      editor.updateAutoIndent(true);
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      // Long enough that the initial parse can't finish within
      // `syncTimeoutMicros` and has to go async. (Built from strings so that
      // the whitespace-only row survives.)
      buffer.setText([
        'class Example {',
        '  if (foo) {',
        '    ',
        '}',
        'let x = 1;\n'.repeat(20000)
      ].join('\n'));

      const languageMode = new WASMTreeSitterLanguageMode({
        grammar, buffer, syncTimeoutMicros: 10
      });
      let startedParsing;
      let parseStarted = new Promise(resolve => startedParsing = resolve);
      let originalParseAsync = languageMode.parseAsync;
      spyOn(languageMode, 'parseAsync').and.callFake(function (...args) {
        let result = originalParseAsync.apply(this, args);
        startedParsing();
        return result;
      });
      buffer.setLanguageMode(languageMode);
      await parseStarted;

      // If the initial parse were already done, this spec would prove nothing.
      expect(languageMode.rootLanguageLayer.tree).toBeNull();

      let parseSpy = spyOn(languageMode, 'parse').and.callThrough();
      editor.setCursorBufferPosition([2, 4]);
      editor.insertText('}', { autoIndent: true });

      expect(parseSpy).not.toHaveBeenCalled();
      // No tree, so no dedent: the row keeps the indentation that was typed.
      expect(editor.lineTextForBufferRow(2)).toEqual(`    }`);

      await languageMode.ready;
      await languageMode.atTransactionEnd();
    });

    describe('when several cursors each ask for a dedent in one transaction', () => {
      // Built from strings so that the whitespace-only rows survive.
      const text = [
        'function a() {',
        '  if (foo) {',
        '    ',
        '}',
        'function b() {',
        '  if (bar) {',
        '    ',
        '}'
      ].join('\n');

      async function setUp() {
        jasmine.useRealClock();
        editor.updateAutoIndent(true);
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
        await grammar.setQueryForTest('indentsQuery', scm`
          ["{"] @indent
          ["}"] @dedent
        `);
        buffer.setText(text);
        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;
        await wait(0);
        editor.setCursorBufferPosition([2, 4]);
        editor.addCursorAtBufferPosition([6, 4]);
        return languageMode;
      }

      it('re-parses synchronously while within the re-parse budget', async () => {
        let languageMode = await setUp();
        let parseSpy = spyOn(languageMode, 'parse').and.callThrough();

        editor.insertText('}', { autoIndent: true });

        expect(parseSpy).toHaveBeenCalled();
        expect(editor.lineTextForBufferRow(2)).toEqual(`  }`);
        expect(editor.lineTextForBufferRow(6)).toEqual(`  }`);
      });

      it('stops re-parsing synchronously once the budget is used up', async () => {
        let languageMode = await setUp();
        languageMode.transactionReparseBudgetMs = 0;
        languageMode.currentTransactionReparseBudgetMs = 0;
        let parseSpy = spyOn(languageMode, 'parse').and.callThrough();

        editor.insertText('}', { autoIndent: true });
        expect(parseSpy).not.toHaveBeenCalled();

        await languageMode.atTransactionEnd();
        await wait(0);
        // The transaction made more than one change, so by the time the tree
        // is fresh it's too late to dedent safely; the rows are left alone.
        expect(editor.lineTextForBufferRow(2)).toEqual(`    }`);
        expect(editor.lineTextForBufferRow(6)).toEqual(`    }`);
      });
    });

    it('maintains indent level through multiple newlines (removeTrailingWhitespace: true)', async () => {
      jasmine.useRealClock();
      editor.updateAutoIndent(true);
      atom.config.set('whitespace.removeTrailingWhitespace', true);
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

        let emptyClassText = dedent`
          class Example {

          }
        `;

        buffer.setText(emptyClassText);

        const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
        buffer.setLanguageMode(languageMode);
        await languageMode.ready;

        editor.setCursorBufferPosition([1, 0]);
        editor.indent();
        await languageMode.atTransactionEnd();
        editor.insertText('// this is a comment', { autoIndent: true });
        await languageMode.atTransactionEnd();
        expect(editor.lineTextForBufferRow(1)).toEqual('  // this is a comment');

        editor.insertNewline();
        await languageMode.atTransactionEnd();
        await wait(0);
        expect(editor.lineTextForBufferRow(2)).toEqual('  ');

        editor.insertNewline();
        await languageMode.atTransactionEnd();
        await wait(0);
        expect(editor.lineTextForBufferRow(3)).toEqual('  ');

        editor.insertNewline();
        await languageMode.atTransactionEnd();
        await wait(0);
        expect(editor.lineTextForBufferRow(4)).toEqual('  ');
    });

    it('does not attempt to adjust indent on pasted text without a newline', async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let textToPaste = `a comment`;
      buffer.setText(textToPaste);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      await wait(0);

      editor.selectAll();
      editor.cutSelectedText();

      let emptyClassText = dedent`
        class Example {
              // this is…
        }
      `;

      buffer.setText(emptyClassText);
      await wait(0);

      editor.setCursorBufferPosition([1, 18]);
      editor.pasteText({ autoIndent: true });
      await wait(0);

      expect(editor.lineTextForBufferRow(1)).toEqual(
        `      // this is…a comment`
      );

      editor.undo();
      await wait(0);

      expect(editor.getText()).toEqual(emptyClassText);
    });

    it('maintains indent level through multiple newlines (removeTrailingWhitespace: false)', async () => {
      jasmine.useRealClock();
      editor.updateAutoIndent(true);
      atom.config.set('whitespace.removeTrailingWhitespace', false);
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      let emptyClassText = dedent`
      class Example {

      }
      `;

      buffer.setText(emptyClassText);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      editor.setCursorBufferPosition([1, 0]);
      editor.indent();
      await languageMode.atTransactionEnd();
      editor.insertText('// this is a comment', { autoIndent: true });
      await languageMode.atTransactionEnd();
      expect(editor.lineTextForBufferRow(1)).toEqual('  // this is a comment');

      editor.insertNewline();
      await languageMode.atTransactionEnd();
      await wait(0);
      expect(editor.lineTextForBufferRow(2)).toEqual('  ');

      editor.insertNewline();
      await languageMode.atTransactionEnd();
      await wait(0);
      expect(editor.lineTextForBufferRow(3)).toEqual('  ');

      editor.insertNewline();
      await languageMode.atTransactionEnd();
      await wait(0);
      expect(editor.lineTextForBufferRow(4)).toEqual('  ');
    });

    it(`can indent properly in a multi-cursor environment without auto-indenting large ranges of the buffer`, async () => {
      jasmine.useRealClock();
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);

      expect(editor.getUndoGroupingInterval()).toBe(300);

      await grammar.setQueryForTest('indentsQuery', scm`
        ["{"] @indent
        ["}"] @dedent
      `);

      const languageMode = new WASMTreeSitterLanguageMode({ grammar, buffer });
      // Force this test to use async indent in all cases.
      languageMode.transactionReparseBudgetMs = 0;
      languageMode.currentTransactionReparseBudgetMs = 0;
      spyOn(languageMode, 'suggestedIndentForBufferRows').and.callThrough();
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      // No spaces after the `{`s in these examples so that we can more easily
      // compare expected output to actual output.
      buffer.setText(dedent`
        function test () {return }

        function test () {return }

        function test () {return }
      `);

      expect(
        languageMode.suggestedIndentForBufferRows
      ).not.toHaveBeenCalled();

      editor.setCursorBufferPosition([0, 18])
      editor.addCursorAtBufferPosition([2, 18])
      editor.addCursorAtBufferPosition([4, 18])

      editor.insertNewline({
        autoIndent: true,
        autoIndentNewline: true,
        autoDecreaseIndent: true
      })

      await wait(0);

      expect(buffer.getText()).toBe(dedent`
        function test () {
          return }

        function test () {
          return }

        function test () {
          return }
      `)
    })

  });

  describe('reading buffer text for parsing', () => {
    beforeEach(() => {
      jasmine.useRealClock();
    });

    async function loadLanguageMode(text, options = {}) {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText(text);
      const languageMode = new WASMTreeSitterLanguageMode({ buffer, grammar, ...options });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;
      return languageMode;
    }

    it('gives each job of an async parse its own time budget', async () => {
      const SYNC_TIMEOUT_MICROS = 1000;
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      // Long enough that the initial parse takes many jobs.
      buffer.setText('let x = 1;\n'.repeat(50000));
      const languageMode = new WASMTreeSitterLanguageMode({
        buffer, grammar, syncTimeoutMicros: SYNC_TIMEOUT_MICROS
      });

      // Time every `Parser#parse` call on the parsers this language mode uses.
      // Each call is one job of an async parse (or the first, synchronous
      // attempt).
      let jobTimes = [];
      let originalGetParser = languageMode.getOrCreateParserForLanguage;
      spyOn(languageMode, 'getOrCreateParserForLanguage').and.callFake(function (...args) {
        let parser = originalGetParser.apply(this, args);
        if (!jobTimes.parsers?.has(parser)) {
          (jobTimes.parsers ??= new Set()).add(parser);
          let originalParse = parser.parse;
          parser.parse = function (...parseArgs) {
            let start = performance.now();
            try {
              return originalParse.apply(this, parseArgs);
            } finally {
              jobTimes.push(performance.now() - start);
            }
          };
        }
        return parser;
      });

      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      // If the parse finished in a few jobs, this spec proves nothing.
      expect(jobTimes.length).toBeGreaterThan(10);

      // Every job but the last should run until its budget is spent. If one
      // budget were shared by all the jobs, every job after the first would
      // stop almost immediately, and the average would be a few microseconds.
      let fullJobs = jobTimes.slice(0, -1);
      let averageMs = fullJobs.reduce((a, b) => a + b, 0) / fullJobs.length;
      expect(averageMs).toBeGreaterThan((SYNC_TIMEOUT_MICROS / 1000) / 2);
    });

    it("doesn't copy the whole buffer when the buffer changes", async () => {
      const languageMode = await loadLanguageMode('let x = 1;\n'.repeat(100));
      spyOn(buffer, 'getText').and.callThrough();

      buffer.insert([0, 0], 'let y = 2;\n');
      await languageMode.atTransactionEnd();
      buffer.setTextInRange([[5, 4], [5, 5]], 'z');
      await languageMode.atTransactionEnd();

      expect(buffer.getText).not.toHaveBeenCalled();
    });

    it('reads correctly when a chunk boundary falls between a CR and LF', async () => {
      // The parse callback returns 1,024 characters at a time. Put the `\r`
      // of a line ending at index 1023, so that the next read starts on the
      // `\n` — an index that no `Point` can represent.
      let firstLine = 'let a = "' + 'x'.repeat(1012) + '";';
      expect(firstLine.length).toBe(1023);
      let text = `${firstLine}\r\nlet b = 1;\r\n`;
      const languageMode = await loadLanguageMode(text);

      let { rootNode } = languageMode.rootLanguageLayer.tree;
      expect(rootNode.hasError).toBe(false);
      expect(rootNode.namedChildren.map(n => n.startIndex)).toEqual([0, 1025]);
      // Reads after the parse go to the live buffer by index, too.
      expect(rootNode.text).toBe(buffer.getText());
    });

    it('reads current text from a cached window, discarding it on every change', async () => {
      // Longer than one 64K window, so reads past it need a second fetch.
      let lines = [];
      for (let i = 0; i < 10000; i++) { lines.push(`let v${i} = ${i};`); }
      let text = lines.join('\n');
      expect(text.length).toBeGreaterThan(2 * 64 * 1024);
      const languageMode = await loadLanguageMode(text);

      // Reads anywhere match the buffer, including past the first window.
      for (let index of [0, 5000, 64 * 1024 - 10, 64 * 1024 + 7, text.length - 5]) {
        let chunk = languageMode.readCurrentText(index);
        expect(chunk.length).toBeGreaterThan(0);
        expect(chunk).toBe(text.slice(index, index + chunk.length));
      }
      expect(languageMode.readCurrentText(text.length)).toBe('');

      // Fill the window, then edit inside it; the next read must see the edit.
      languageMode.readCurrentText(0);
      buffer.setTextInRange([[0, 0], [0, 3]], 'const');
      expect(languageMode.readCurrentText(0).startsWith('const v0 = 0;')).toBe(true);

      // And so must `node.text`, which reads through the same path.
      await languageMode.atTransactionEnd();
      let { rootNode } = languageMode.rootLanguageLayer.tree;
      expect(rootNode.firstChild.text).toBe('const v0 = 0;');
      expect(rootNode.text).toBe(buffer.getText());
    });

    it("doesn't start a parse once the language mode is destroyed", async () => {
      // A layer's first update waits for its language to load, so its parse
      // can begin after the language mode and buffer are gone.
      const languageMode = await loadLanguageMode('let x = 1;');
      let language = languageMode.rootLanguageLayer.grammar.getLanguageSync();
      buffer.destroy();

      let result;
      expect(() => {
        result = languageMode.parseAsync(language, null, undefined);
      }).not.toThrow();
      expect(await result).toBeNull();
    });

    it('parses the text as it was when an async parse began', async () => {
      const languageMode = await loadLanguageMode('let x = 1;\n'.repeat(20000), {
        syncTimeoutMicros: 10
      });
      let parseSpy = spyOn(languageMode, 'parseAsync').and.callThrough();

      buffer.setTextInRange([[0, 0], [0, 0]], 'const y = 2;\n');
      // If the reparse finished synchronously, this spec proves nothing.
      expect(parseSpy.calls.mostRecent().returnValue.then).toBeDefined();
      expect(buffer.getTextSnapshotCount()).toBe(1);

      // Edit again while that parse is still running.
      buffer.setTextInRange([[1, 0], [1, 0]], 'const z = 3;\n');
      await languageMode.atTransactionEnd();
      await languageMode.atTransactionEnd();

      // Every snapshot was released when its parse finished.
      expect(buffer.getTextSnapshotCount()).toBe(0);

      // The incrementally updated tree matches a fresh parse of the final text.
      let freshBuffer = new TextBuffer({ text: buffer.getText() });
      let freshMode = await (async () => {
        const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
        const mode = new WASMTreeSitterLanguageMode({ buffer: freshBuffer, grammar });
        freshBuffer.setLanguageMode(mode);
        await mode.ready;
        return mode;
      })();
      let tree = languageMode.rootLanguageLayer.tree;
      expect(tree.rootNode.hasError).toBe(false);
      expect(tree.rootNode.toString()).toBe(freshMode.rootLanguageLayer.tree.rootNode.toString());
      freshMode.destroy();
      freshBuffer.destroy();
    });
  });

  describe('.destroy', () => {
    beforeEach(() => {
      jasmine.useRealClock();
    });

    it('releases the emitter, layers, and parsers', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('let x = 1;');
      const languageMode = new WASMTreeSitterLanguageMode({ buffer, grammar });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let layer = languageMode.rootLanguageLayer;

      buffer.setLanguageMode(null);

      expect(languageMode.emitter.disposed).toBe(true);
      expect(languageMode.parsersByLanguage.size).toBe(0);
      expect(layer.destroyed).toBe(true);
      expect(layer.tree).toBeNull();
    });

    it('settles a pending transaction when destroyed mid-update', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('let x = 1;');
      const languageMode = new WASMTreeSitterLanguageMode({ buffer, grammar });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      // The edit starts a transaction whose update finishes asynchronously;
      // replace the language mode before it does.
      buffer.setText('');
      buffer.setLanguageMode(null);

      // Callers holding on to the old language mode must not wait forever.
      let outcome = await Promise.race([
        languageMode.atTransactionEnd().then(() => 'settled'),
        new Promise(resolve => setTimeout(() => resolve('pending'), 1000))
      ]);
      expect(outcome).toBe('settled');
    });

    it('cancels an in-progress async parse when the language mode is destroyed', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('let x = 1;\n'.repeat(20000));
      const languageMode = new WASMTreeSitterLanguageMode({
        buffer,
        grammar,
        syncTimeoutMicros: 10
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let layer = languageMode.rootLanguageLayer;
      let parseSpy = spyOn(languageMode, 'parseAsync').and.callThrough();
      buffer.setTextInRange([[0, 0], [0, 0]], 'const y = 2;\n');

      // If the reparse finished synchronously, this spec proves nothing.
      expect(parseSpy.calls.mostRecent().returnValue.then).toBeDefined();
      let parsePromise = layer.currentParsePromise;

      buffer.setLanguageMode(null);

      // The next batch must not run against the deleted `Parser`.
      await parsePromise;
      expect(layer.tree).toBeNull();
    });

    it('cancels an in-progress async parse when only the layer is destroyed', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('let x = 1;\n'.repeat(20000));
      const languageMode = new WASMTreeSitterLanguageMode({
        buffer,
        grammar,
        syncTimeoutMicros: 10
      });
      buffer.setLanguageMode(languageMode);
      await languageMode.ready;

      let layer = languageMode.rootLanguageLayer;
      let parseSpy = spyOn(languageMode, 'parseAsync').and.callThrough();
      buffer.setTextInRange([[0, 0], [0, 0]], 'const y = 2;\n');
      expect(parseSpy.calls.mostRecent().returnValue.then).toBeDefined();
      let parsePromise = layer.currentParsePromise;

      layer.destroy();

      // The finished parse must not assign a new (and never-deleted) tree to
      // the destroyed layer.
      await parsePromise;
      expect(layer.tree).toBeNull();
    });

    it('creates no layers or parsers if destroyed before it is ready', async () => {
      const grammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
      buffer.setText('let x = 1;');
      const languageMode = new WASMTreeSitterLanguageMode({ buffer, grammar });
      buffer.setLanguageMode(languageMode);
      let ready = languageMode.ready;
      buffer.setLanguageMode(null);

      await ready;
      expect(languageMode.rootLanguageLayer).toBeNull();
      expect(languageMode.parsersByLanguage.size).toBe(0);
    });
  });
});

async function nextHighlightingUpdate(languageMode) {
  return await languageMode.atTransactionEnd();
}

// function nextHighlightingUpdate(languageMode) {
//   return new Promise(resolve => {
//     const subscription = languageMode.onDidChangeHighlighting(() => {
//       subscription.dispose();
//       resolve();
//     });
//   });
// }

// Seeks a fresh highlight iterator from `start` to `end`, then walks it to
// exhaustion. Returns the already-open scopes and every boundary reported,
// with scope IDs translated to scope names.
function collectBoundaries(languageMode, start, end) {
  const iterator = languageMode.buildHighlightIterator();
  const names = (ids) => ids.map(id => languageMode.scopeNameForScopeId(id));
  const openScopes = names(iterator.seek(start, end) || []);
  const boundaries = [];

  for (let i = 0; i < 10000; i++) {
    let position = Point.fromObject(iterator.getPosition());
    if (position.isEqual(Point.INFINITY)) break;
    boundaries.push({
      position,
      close: names(iterator.getCloseScopeIds()),
      open: names(iterator.getOpenScopeIds())
    });
    iterator.moveToSuccessor();
  }

  return { openScopes, boundaries };
}

// The portion of a `collectBoundaries` result at or before `end`.
function boundariesThrough(result, end) {
  return {
    openScopes: result.openScopes,
    boundaries: result.boundaries.filter(
      b => b.position.isLessThanOrEqual(end)
    )
  };
}

function getDisplayText(editor) {
  return editor.displayLayer.getText();
}

function expectTokensToEqual(editor, expectedTokenLines) {
  const lastRow = editor.getLastScreenRow();

  let baseScope = editor.getBuffer().getLanguageMode().grammar.scopeName;
  let languageMode = editor.getBuffer().getLanguageMode();
  let layers = languageMode.getAllLanguageLayers();
  let baseScopeClasses = new Set();

  // Ignore the base scope applied within each language layer.
  for (let layer of layers) {
    let grammar = layer.grammar;
    if (!grammar) { continue; }
    let scopeClass = layer.grammar.scopeName
      .split('.')
      .map(p => `syntax--${p}`)
      .join(' ');
    baseScopeClasses.add(scopeClass);
  }

  // Assert that the correct tokens are returned regardless of which row
  // the highlighting iterator starts on.
  for (let startRow = 0; startRow <= lastRow; startRow++) {
    // Clear the screen line cache between iterations, but not on the first
    // iteration, so that the first iteration tests that the cache has been
    // correctly invalidated by any changes.
    if (startRow > 0) {
      editor.displayLayer.clearSpatialIndex();
    }

    editor.displayLayer.getScreenLines(startRow, Infinity);

    const tokenLines = [];
    for (let row = startRow; row <= lastRow; row++) {
      let lineTokens = editor.tokensForScreenRow(row);
      let result = [];

      for (let token of lineTokens) {
        let { text, scopes: rawScopes } = token;
        let scopes = [];
        for (let scope of rawScopes) {
          if (baseScopeClasses.has(scope)) { continue; }
          scopes.push(
            scope
              .split(' ')
              .map(c => c.replace('syntax--', ''))
              .join(' ')
          );
        }
        result.push({ text, scopes });
      }
      tokenLines[row] = result;
    }

    // console.log('EXPECTED:', expectedTokenLines);
    // console.log('ACTUAL:', tokenLines);

    for (let row = startRow; row <= lastRow; row++) {
      const tokenLine = tokenLines[row];
      const expectedTokenLine = expectedTokenLines[row];

      for (let i = 0; i < tokenLine.length; i++) {
        let line = tokenLine[i], expectedLine = expectedTokenLine[i];
        expect(tokenLine[i]).toEqual(
          expectedTokenLine[i],
          `Token ${i}, row: ${row}, startRow: ${startRow}`
        );
      }
    }
  }

  // Fully populate the screen line cache again so that cache invalidation
  // due to subsequent edits can be tested.
  editor.displayLayer.getScreenLines(0, Infinity);
}

const HTML_INNERHTML_ASSIGNMENT_INJECTION_POINT = {
  type: 'assignment_expression',

  language(callExpression) {
    const { firstChild } = callExpression;
    if (firstChild.type === 'member_expression') {
      if (firstChild.lastChild.text === 'innerHTML') {
        return 'html';
      }
    }
  },

  content(callExpression) {
    const { lastChild } = callExpression;
    if (lastChild.type === 'template_string') {
      return stringFragmentsOfTemplateString(lastChild);
    }
  },
};


const HTML_TEMPLATE_LITERAL_INJECTION_POINT = {
  type: 'call_expression',
  language(node) {
    if (
      node.lastChild?.type === 'template_string' &&
      node.firstChild?.type === 'identifier'
    ) {
      return node.firstChild?.text;
    }
  },
  content(node) {
    return stringFragmentsOfTemplateString(node.lastChild);
  }
};

const SCRIPT_TAG_INJECTION_POINT = {
  type: 'script_element',
  language() {
    return 'javascript';
  },
  content(node) {
    return node?.child(1);
  }
};

const JSDOC_INJECTION_POINT = {
  type: 'comment',
  language(comment) {
    if (comment.text?.startsWith('/**')) return 'jsdoc';
  },
  content(comment) {
    return comment;
  }
};


function stringFragmentsOfTemplateString(templateStringNode) {
  return templateStringNode.children.filter(
    c => c.type === 'string_fragment'
  );
}

// Builds a JavaScript language mode for `buffer` with the given highlights
// query. If `regexQuery` is given, also registers a regex grammar with that
// query, plus an injection point for `regex_pattern` nodes configured with
// `includeChildren` and `coverShallowerScopes`.
async function prepareTSLanguageMode(buffer, {
  jsQuery,
  regexQuery,
  includeChildren = false,
  coverShallowerScopes = false
}) {
  if (regexQuery === undefined && (includeChildren || coverShallowerScopes)) {
    throw new Error(`includeChildren and coverShallowerScopes only apply when regexQuery is given`);
  }

  jasmine.useRealClock();
  const jsGrammar = new WASMTreeSitterGrammar(atom.grammars, jsGrammarPath, jsConfig);
  preparedGrammars.push(jsGrammar);

  if (regexQuery !== undefined) {
    let tempJsRegexConfig = {
      ...jsRegexConfig,
      injectionRegex: '^(js-regex-for-test)$'
    };
    const regexGrammar = new WASMTreeSitterGrammar(atom.grammars, jsRegexGrammarPath, tempJsRegexConfig);
    preparedGrammars.push(regexGrammar);
    await regexGrammar.setQueryForTest('highlightsQuery', regexQuery);

    jsGrammar.addInjectionPoint({
      type: 'regex_pattern',
      language(regex) {
        return 'js-regex-for-test';
      },
      content(regex) {
        return regex;
      },
      includeChildren,
      languageScope: null,
      coverShallowerScopes
    });
    atom.grammars.addGrammar(regexGrammar);
  }

  await jsGrammar.setQueryForTest('highlightsQuery', jsQuery);
  atom.grammars.addGrammar(jsGrammar);

  const languageMode = new WASMTreeSitterLanguageMode({
    grammar: jsGrammar,
    buffer,
    config: atom.config,
    grammars: atom.grammars
  });
  buffer.setLanguageMode(languageMode);
  await languageMode.ready;
  return languageMode;
}
