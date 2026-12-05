const fs = require('fs');
const path = require('path');
const CSON = require('season');

// Every query file that ships with a bundled Tree-sitter grammar should
// compile against the version of `web-tree-sitter` we vendor.
//
// A query that fails to compile doesn't produce a visible error; Pulsar just
// loses every capture of that query type for that grammar. And since all of a
// grammar's files for one query type are concatenated into a single query,
// one bad pattern takes down the whole type: all of a language's
// highlighting, or all of its indentation hinting.
//
// `web-tree-sitter` upgrades are the usual culprit: newer versions validate
// query patterns more strictly. The integration tests only exercise
// highlighting for a subset of languages, so this spec covers every grammar
// and every query type.

const PACKAGES_PATH = path.join(__dirname, '..', 'packages');

function findBundledTreeSitterGrammars() {
  let results = [];
  for (let packageName of fs.readdirSync(PACKAGES_PATH)) {
    let grammarsPath = path.join(PACKAGES_PATH, packageName, 'grammars');
    if (!fs.existsSync(grammarsPath)) continue;
    for (let fileName of fs.readdirSync(grammarsPath)) {
      if (!fileName.endsWith('.cson')) continue;
      let grammarPath = path.join(grammarsPath, fileName);
      let params = CSON.readFileSync(grammarPath);
      if (params.type !== 'modern-tree-sitter') continue;
      results.push({ grammarPath, params, label: `${packageName}/${fileName}` });
    }
  }
  return results;
}

describe('Bundled Tree-sitter grammars', () => {
  const grammars = findBundledTreeSitterGrammars();

  it('finds bundled Tree-sitter grammars to check', () => {
    // Guard against this spec silently checking nothing if the layout of
    // `packages` ever changes.
    expect(grammars.length).toBeGreaterThan(0);
  });

  for (let { grammarPath, params, label } of grammars) {
    it(`compiles every query for ${label}`, async () => {
      jasmine.useRealClock();

      let grammar = atom.grammars.readGrammarSync(grammarPath);
      await grammar.getLanguage();

      let queryTypes = Object.keys(params.treeSitter ?? {})
        .filter(key => key.endsWith('Query'));

      for (let queryType of queryTypes) {
        let error = null;
        try {
          await grammar.getQuery(queryType);
        } catch (err) {
          error = err;
        }
        // Include the query type and the error message in the failure so
        // that the broken file is easy to find.
        expect(error ? `${queryType}: ${error.message}` : null).toBe(null);
      }
    });
  }
});
