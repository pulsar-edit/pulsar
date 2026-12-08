exports.activate = function () {
  // Detect comments that begin with `/**` and inject the JSDoc grammar.
  for (const scopeName of ['source.ts', 'source.tsx', 'source.flow']) {
    atom.grammars.addInjectionPoint(scopeName, {
      query: String.raw`((comment) @injection (#match? @injection "^/\\*\\*"))`,
      type: 'comment',
      language(comment) {
        if (comment.text.startsWith('/**')) return 'jsdoc';
      },
      content(comment) {
        return comment;
      },
      languageScope: null,
      // coverShallowerScopes: true
    });

    // Detect "html`<div></div>`" and the like. Tagged template literals will
    // inject the appropriate grammar when the name of the tag matches a
    // grammar identifier.
    atom.grammars.addInjectionPoint(scopeName, {
      type: 'call_expression',
      query: `
        (call_expression
          function: [(identifier) (member_expression)]
          arguments: (template_string)) @injection
      `,

      language(callExpression) {
        const { firstChild } = callExpression;
        switch (firstChild.type) {
          case 'identifier':
            return languageStringForTemplateTag(firstChild.text);
          case 'member_expression':
            if (firstChild.startPosition.row === firstChild.endPosition.row) {
              return languageStringForTemplateTag(firstChild.text);
            }
        }
      },

      content(callExpression) {
        const { lastChild } = callExpression;
        if (lastChild.type === 'template_string') {
          return stringFragmentsOfTemplateString(lastChild);
        }
      }
    });

    // Detect `foo.innerHTML = "<div>…</div>"` and inject the HTML grammar into
    // the assigned string.
    atom.grammars.addInjectionPoint(scopeName, {
      type: 'assignment_expression',
      query: `
        ((assignment_expression
          left: (member_expression property: (property_identifier) @_prop)
          right: (template_string)) @injection
          (#eq? @_prop "innerHTML"))
      `,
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
      }
    });

    // Detect regular expression literals and inject the regex grammar.
    atom.grammars.addInjectionPoint(scopeName, {
      type: 'regex_pattern',
      language() {
        return 'ts-regex';
      },
      content(regex) {
        return regex;
      },
      languageScope: null
    });
  }
};

exports.consumeHyperlinkInjection = (hyperlink) => {
  for (const scopeName of ['source.ts', 'source.tsx', 'source.flow']) {
    hyperlink.addInjectionPoint(scopeName, {
      types: ['template_string', 'string_fragment', 'comment']
    });
  }
};

exports.consumeTodoInjection = (todo) => {
  for (const scopeName of ['source.ts', 'source.tsx', 'source.flow']) {
    todo.addInjectionPoint(scopeName, { types: ['comment'] });
  }
};


const STYLED_REGEX = /\bstyled\b/i;

function languageStringForTemplateTag(tag) {
  if (STYLED_REGEX.test(tag)) {
    return 'CSS';
  } else {
    return tag;
  }
}

function stringFragmentsOfTemplateString(templateStringNode) {
  return templateStringNode.children.filter(
    c => c.type === 'string_fragment'
  );
}
