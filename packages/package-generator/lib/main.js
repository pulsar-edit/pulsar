const {CompositeDisposable} = require('atom')

module.exports = {
  // This package deliberately avoids `activationCommands`; placeholder commands
  // can't have descriptions, so the command palette wouldn't show ours until
  // after the package had activated. Instead, we activate eagerly and defer
  // loading of the view.
  activate() {
    this.disposables = new CompositeDisposable(
      atom.commands.add('atom-workspace', {
        'package-generator:generate-package': () => this.attach('package'),
        'package-generator:generate-transpiled-javascript-package': {
          displayName: 'Package Generator: Generate Transpiled JavaScript Package',
          description: 'Uses a build step so that the package can use ESM-only dependencies',
          didDispatch: () => this.attach('package', { syntax: 'javascript-transpiled' })
        },
        'package-generator:generate-typescript-package': {
          displayName: 'Package Generator: Generate TypeScript Package',
          description: 'Uses a build step to compile TypeScript and support ESM-only dependencies',
          didDispatch: () => this.attach('package', { syntax: 'typescript' })
        },
        'package-generator:generate-language-package': () => this.attach('language'),
        'package-generator:generate-syntax-theme': () => this.attach('theme')
      })
    )
  },

  deactivate() {
    this.disposables?.dispose()
    this.view?.destroy()
    this.view = null
  },

  attach(mode, options) {
    if (!this.view) {
      const PackageGeneratorView = require('./package-generator-view')
      this.view = new PackageGeneratorView()
    }
    this.view.attach(mode, options)
  }
}
