const LATER_CALLBACKS = new Set(['then', 'catch', 'finally', 'setTimeout']);
const SAME_TIME_CALLBACKS = new Set(['forEach', 'map', 'filter', 'find', 'findIndex', 'findLast', 'some', 'every', 'reduce', 'flatMap', 'sort']);

const isLoop = (node) => /^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(node.type);

function getStaticPropertyName(node, computed) {
  if(!computed && node.type === 'Identifier') return node.name;
  if(node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if(node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value?.cooked;
}

function isNamedMember(node, name) {
  return getStaticPropertyName(node.property, node.computed) === name;
}

function findDestructuredProperty(pattern, name) {
  return pattern.properties.find((property) => property.type === 'Property' &&
    getStaticPropertyName(property.key, property.computed) === name);
}

function getCalleeName(call) {
  const {callee} = call;
  if(callee.type === 'Identifier') return callee.name;
  if(callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') return callee.property.name;
}

function getCallbackKind(node) {
  const parent = node.parent;
  if(parent?.type === 'NewExpression' && parent.arguments[0] === node &&
    parent.callee.type === 'Identifier' && parent.callee.name === 'Promise') {
    return 'now';
  }

  if(parent?.type === 'CallExpression') {
    if(parent.callee === node) return 'now';
    if(parent.arguments.includes(node)) {
      const name = getCalleeName(parent);
      if(LATER_CALLBACKS.has(name)) return 'later';
      if(SAME_TIME_CALLBACKS.has(name)) return 'now';
    }
  }
}

function isAccountRead(node) {
  const {parent} = node;
  return !(parent.type === 'AssignmentExpression' && parent.left === node) &&
    !(parent.type === 'MemberExpression' && parent.object === node && isNamedMember(parent, 'all'));
}

function isKeptUnbound(node) {
  let kept = node;
  while(kept.parent.type === 'MemberExpression' && kept.parent.object === kept) {
    kept = kept.parent;
  }

  while(/^(LogicalExpression|TSAsExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(kept.parent.type) ||
    (kept.parent.type === 'ConditionalExpression' && kept.parent.test !== kept)) {
    kept = kept.parent;
  }

  const {parent} = kept;
  return (parent.type === 'VariableDeclarator' && parent.init === kept) ||
    (parent.type === 'AssignmentExpression' && parent.right === kept && parent.left.type === 'Identifier');
}

const READ_AFTER_WAIT = 'Managers read after an await, or in a callback that runs later, are those of whichever account ' +
  'the tab shows by then. Read them once at the start of the function - ' +
  '`const managers = bindManagersToSession(rootScope.managers)` - and use that.';
const KEPT_UNBOUND = 'Managers kept for after a wait follow whichever account the tab shows by then: keep them bound - ' +
  '`const managers = bindManagersToSession(rootScope.managers)`.';
const POPUP_AFTER_WAIT = 'A popup opened after a wait would open over whichever account the tab shows by then: hand it ' +
  'the managers read before the wait - `<PopupElement managers={managers}>` - and it does not open once their ' +
  'account session is over.';

function findPopupWithoutManagers(node) {
  if(!node || typeof node.type !== 'string') return;
  if(node.type === 'JSXOpeningElement' && node.name.type === 'JSXIdentifier' && node.name.name === 'PopupElement') {
    const handed = node.attributes.some((attribute) => attribute.type === 'JSXSpreadAttribute' ||
      (attribute.name?.type === 'JSXIdentifier' && attribute.name.name === 'managers'));
    return handed ? undefined : node;
  }

  for(const key in node) {
    if(key === 'parent') continue;
    const value = node[key];
    const found = Array.isArray(value) ?
      value.reduce((found, child) => found || findPopupWithoutManagers(child), undefined) :
      (value && typeof value === 'object' ? findPopupWithoutManagers(value) : undefined);
    if(found) return found;
  }
}

const managersBeforeAwait = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Managers are read once, before the first await: after it they would be those of the account the tab shows by then'
    },
    schema: [{
      type: 'object',
      properties: {
        // * where `this.managers` are tied to an account by construction (a chat's, a call's)
        allowThis: {type: 'boolean'}
      },
      additionalProperties: false
    }]
  },
  create(context) {
    const allowThis = !!context.options[0]?.allowThis;
    const frames = [];

    const isManagersOwner = (node) => (node.type === 'Identifier' && node.name === 'rootScope') ||
      (node.type === 'ThisExpression' && !allowThis);
    const isManagers = (node) => isNamedMember(node, 'managers') && isManagersOwner(node.object);

    const enter = (node) => {
      const kind = getCallbackKind(node);
      const outer = frames[frames.length - 1];
      if(kind === 'later' && outer) outer.hasLater = true;
      if(kind !== 'now' && outer) outer.hasClosure = true;
      frames.push({
        node,
        waitedBefore: kind === 'later' || (kind === 'now' && !!outer && (outer.awaits.length > 0 || outer.waitedBefore)),
        hasLater: false,
        hasClosure: false,
        awaits: [],
        loops: [],
        reads: [],
        kept: [],
        popups: []
      });
    };

    const leave = () => {
      const frame = frames.pop();
      const waits = frame.awaits.length > 0 || frame.hasLater;
      const keepsForLater = waits || frame.hasClosure;
      const isAfterWait = (node) => frame.waitedBefore ||
        frame.awaits.some((position) => position < node.range[0]) ||
        frame.loops.some((loop) => loop.hasAwait && loop.range[0] <= node.range[0] && node.range[1] <= loop.range[1]);
      for(const read of frame.reads) {
        if(isAfterWait(read)) {
          context.report({node: read, message: READ_AFTER_WAIT});
        } else if(keepsForLater && isKeptUnbound(read)) {
          context.report({node: read, message: KEPT_UNBOUND});
        }
      }

      for(const {call, popup} of frame.popups) {
        if(isAfterWait(call)) {
          context.report({node: popup, message: POPUP_AFTER_WAIT});
        }
      }

      if(keepsForLater) {
        for(const node of frame.kept) {
          context.report({node, message: KEPT_UNBOUND});
        }
      }
    };

    const onWait = (node) => {
      const frame = frames[frames.length - 1];
      if(!frame) return;
      frame.awaits.push(node.range[1]);
      for(let parent = node.parent; parent && parent !== frame.node; parent = parent.parent) {
        if(isLoop(parent)) {
          const loop = frame.loops.find((loop) => loop.node === parent);
          if(loop) loop.hasAwait = true;
        }
      }
    };

    return {
      'FunctionDeclaration': enter,
      'FunctionExpression': enter,
      'ArrowFunctionExpression': enter,
      'FunctionDeclaration:exit': leave,
      'FunctionExpression:exit': leave,
      'ArrowFunctionExpression:exit': leave,
      ':matches(ForStatement, ForInStatement, ForOfStatement, WhileStatement, DoWhileStatement)'(node) {
        frames[frames.length - 1]?.loops.push({node, range: node.range, hasAwait: false});
        if(node.type === 'ForOfStatement' && node.await) onWait(node);
      },
      'AwaitExpression:exit': onWait,
      MemberExpression(node) {
        if(!isManagers(node) || !isAccountRead(node)) return;
        frames[frames.length - 1]?.reads.push(node);
      },
      CallExpression(node) {
        if(node.callee.type !== 'Identifier' || node.callee.name !== 'createPopup') return;
        const popup = findPopupWithoutManagers(node.arguments[0]);
        if(popup) frames[frames.length - 1]?.popups.push({call: node, popup});
      },
      VariableDeclarator(node) {
        if(node.id.type !== 'ObjectPattern' || !node.init || !isManagersOwner(node.init)) return;
        if(findDestructuredProperty(node.id, 'managers')) frames[frames.length - 1]?.kept.push(node);
      }
    };
  }
};

function jsxElementName(name) {
  if(!name) return '';
  if(name.type === 'JSXIdentifier') return name.name;
  if(name.type === 'JSXMemberExpression') return `${jsxElementName(name.object)}.${jsxElementName(name.property)}`;
  return '';
}

const radioFieldInsideRow = {
  meta: {
    type: 'problem',
    docs: {
      description: 'RadioFieldTsx must be mounted inside Row.RadioField or RowTsx.RadioField'
    },
    schema: []
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if(jsxElementName(node.name) !== 'RadioFieldTsx') return;
        for(let parent = node.parent; parent; parent = parent.parent) {
          if(parent.type === 'JSXElement') {
            const name = jsxElementName(parent.openingElement?.name);
            if(name === 'Row.RadioField' || name === 'RowTsx.RadioField') return;
          }
        }
        context.report({
          node,
          message: 'Mount RadioFieldTsx inside <Row.RadioField> (or <RowTsx.RadioField>).'
        });
      }
    };
  }
};

const walletAvailableOnlyInRelease = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Read wallet_available only through src/lib/wallet/release.ts'
    },
    schema: []
  },
  create(context) {
    const message = 'Read wallet availability through @lib/wallet/release instead of referencing wallet_available directly.';
    return {
      Identifier(node) {
        if(node.name !== 'wallet_available') return;
        context.report({node, message});
      },
      Literal(node) {
        if(node.value === 'wallet_available') {
          context.report({node, message});
        }
      },
      TemplateLiteral(node) {
        if(node.expressions.length === 0 && node.quasis[0]?.value?.cooked === 'wallet_available') {
          context.report({node, message});
        }
      }
    };
  }
};

const noDirectLangStrings = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Use i18n()/I18n.IntlElement/I18n.format() directly instead of reading I18n.strings for fallbacks'
    },
    schema: []
  },
  create(context) {
    const message = 'Use i18n(), I18n.IntlElement, or I18n.format() directly instead of reading I18n.strings. ' +
      'Never add runtime fallbacks for static keys from src/lang.ts.';
    const checkDestructuring = (pattern, source) => {
      if(pattern.type !== 'ObjectPattern' || !source || source.type !== 'Identifier' || source.name !== 'I18n') return;
      const prop = findDestructuredProperty(pattern, 'strings');
      if(prop) context.report({node: prop, message});
    };
    return {
      MemberExpression(node) {
        if(node.object.type === 'Identifier' && node.object.name === 'I18n' && isNamedMember(node, 'strings')) {
          context.report({node, message});
        }
      },
      VariableDeclarator(node) {
        checkDestructuring(node.id, node.init);
      },
      AssignmentExpression(node) {
        checkDestructuring(node.left, node.right);
      }
    };
  }
};

export default {
  meta: {name: 'tweb'},
  rules: {
    'managers-before-await': managersBeforeAwait,
    'radio-field-inside-row': radioFieldInsideRow,
    'wallet-available-only-in-release': walletAvailableOnlyInRelease,
    'no-direct-lang-strings': noDirectLangStrings
  }
};
