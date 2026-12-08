exports.activate = function () {
  if (!atom.grammars.addInjectionPoint) return;

  // Detect "html`<div></div>`" and the like. Tagged template literals will
  // inject the appropriate grammar when the name of the tag matches a
  // grammar identifier.
  atom.grammars.addInjectionPoint('source.js', {
    type: 'call_expression',
    query: `
        (call_expression
          function: [(identifier) (call_expression) (member_expression)]
          arguments: (template_string)) @injection
      `,

    language(callExpression) {
      const { firstChild } = callExpression;
      switch (firstChild.type) {
        case 'identifier':
          return languageStringForTemplateTag(firstChild.text);
        case 'call_expression':
          return languageStringForTemplateTag(firstChild.children[0].text);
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
  atom.grammars.addInjectionPoint('source.js', {
    type: 'assignment_expression',
    query: `
      ((assignment_expression
        left: (member_expression property: (property_identifier) @_prop)
        right: (template_string)) @injection
        (#eq? @_prop "innerHTML"))
    `,

    language(expression) {
      const { firstChild } = expression;
      if (firstChild.type === 'member_expression') {
        if (firstChild.lastChild.text === 'innerHTML') {
          return 'html';
        }
      }
    },

    content(expression) {
      const { lastChild } = expression;
      if (lastChild.type === 'template_string') {
        return stringFragmentsOfTemplateString(lastChild);
      }
    }
  });

  atom.grammars.addInjectionPoint('source.js', {
    type: 'regex_pattern',
    language() {
      return 'js-regex';
    },
    content(regex) {
      return regex;
    },
    languageScope: null
  });

  // Detect comments that begin with `/**` and inject the JSDoc grammar.
  atom.grammars.addInjectionPoint('source.js', {
    type: 'comment',
    query: String.raw`((comment) @injection (#match? @injection "^/\\*\\*"))`,
    language(comment) {
      if (comment.text.startsWith('/**')) return 'jsdoc';
    },
    content(comment) {
      return comment;
    },
    languageScope: null,
    coverShallowerScopes: true
  });
};

exports.consumeHyperlinkInjection = (hyperlink) => {
  hyperlink.addInjectionPoint('source.js', {
    types: ['comment', 'template_string', 'string_fragment']
  });
};

exports.consumeTodoInjection = (todo) => {
  todo.addInjectionPoint('source.js', { types: ['comment'] });
};

const CSS_REGEX = /\bstyled\b|\bcss\b/i;
const GQL_REGEX = /\bgraphql\b|\bgql\b/i;
const SQL_REGEX = /\bsql\b/i;

function languageStringForTemplateTag(tag) {
  if (CSS_REGEX.test(tag)) {
    return 'CSS';
  } else if (GQL_REGEX.test(tag)) {
    return 'GraphQL';
  } else if (SQL_REGEX.test(tag)) {
    return 'SQL';
  } else {
    return tag;
  }
}

function stringFragmentsOfTemplateString(templateStringNode) {
  return templateStringNode.children.filter(
    c => c.type === 'string_fragment'
  );
}
