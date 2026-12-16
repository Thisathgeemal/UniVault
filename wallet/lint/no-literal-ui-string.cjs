// @ts-check
'use strict';
/**
 * ESLint rule `univault/no-literal-ui-string` (Decision 092, mobile-wallet.md §34): the wallet never
 * writes UI text in code. Every word a holder can see or hear comes from t() (en.ts + si.ts).
 *
 * Reported (when the text has a letter in it; punctuation, digits and symbols alone are fine):
 * - JSX text: `<AppText>Hello</AppText>`;
 * - a string or template literal in a UI prop: `title`, `label`, `message`, `placeholder`,
 *   `accessibilityLabel`, `accessibilityHint` (web: `alt`, `aria-label`, `aria-description`, `aria-roledescription`, `aria-valuetext`) and any prop ending in Label, Title, Message, Hint,
 *   Text, Subtitle, Description, Caption or Heading (`confirmLabel`, `headerTitle`, …), as a JSX
 *   attribute or in an object literal (navigation options, toasts, Share.share);
 * - a literal argument of `Alert.alert` / `Alert.prompt` (native dialogs).
 *
 * Allow-list (minimal, here and nowhere else): props that are NOT text (`testID`, `nativeID`,
 * `accessibilityRole`, `accessibilityLanguage`, `name` of an icon, `variant`, `tone`, …) are never
 * looked at, because only text props are checked. A string that is genuinely not translatable
 * (a protocol name in a dev-only screen) gets an inline
 * `// eslint-disable-next-line univault/no-literal-ui-string -- <reason>`.
 */
const TEXT_PROP =
  /^(title|label|message|placeholder|subtitle|description|caption|heading|text|accessibilityLabel|accessibilityHint|alt|aria-label|aria-description|aria-roledescription|aria-valuetext)$|(Label|Title|Message|Hint|Text|Subtitle|Description|Caption|Heading)$/;
/** Text props whose value is a key, a style or a format, not words (e.g. `titleKey` is a t() key). */
const NOT_TEXT_PROP = /(Key|Style|Color|Colour|Variant|Format|Id|ID)$/;
const HAS_LETTER = /\p{L}/u;

const isTextProp = (name) => TEXT_PROP.test(name) && !NOT_TEXT_PROP.test(name);

/** The literal words of a string or template literal (template expressions ignored), or null. */
function literalWords(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral')
    return node.quasis.map((q) => q.value.cooked ?? '').join(' ');
  // `busy ? 'Saving' : t('x')`, `label ?? 'Untitled'`: the literal branches count
  const branches =
    node.type === 'ConditionalExpression'
      ? [node.consequent, node.alternate]
      : node.type === 'LogicalExpression'
        ? [node.left, node.right]
        : [];
  const words = branches.map(literalWords).filter((w) => w !== null);
  return words.length > 0 ? words.join(' ') : null;
}

/** @type {import('eslint').Rule.RuleModule} */
const noLiteralUiString = {
  meta: {
    type: 'problem',
    docs: { description: 'UI text only through t(): no literal words in JSX or UI props' },
    schema: [],
    messages: {
      jsxText: 'Literal UI text "{{text}}": use t() with a key in en.ts AND si.ts.',
      prop: 'Literal text in "{{prop}}": use t() with a key in en.ts AND si.ts.',
      alert: 'Literal text in Alert.{{method}}: use t() with a key in en.ts AND si.ts.',
    },
  },
  create(context) {
    const reportValue = (node, prop) => {
      const words = literalWords(node);
      if (words !== null && HAS_LETTER.test(words)) {
        context.report({ node, messageId: 'prop', data: { prop } });
      }
    };
    return {
      JSXText(node) {
        const text = node.value.trim();
        if (HAS_LETTER.test(text)) {
          context.report({ node, messageId: 'jsxText', data: { text: text.slice(0, 40) } });
        }
      },
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || !isTextProp(node.name.name)) return;
        const value =
          node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
        reportValue(value, node.name.name);
      },
      Property(node) {
        if (node.parent?.type !== 'ObjectExpression' || node.computed) return;
        const name =
          node.key.type === 'Identifier'
            ? node.key.name
            : node.key.type === 'Literal'
              ? String(node.key.value)
              : null;
        if (name && isTextProp(name)) reportValue(node.value, name);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'Alert' &&
          callee.property.type === 'Identifier' &&
          (callee.property.name === 'alert' || callee.property.name === 'prompt')
        ) {
          for (const arg of node.arguments) {
            const words = literalWords(arg);
            if (words !== null && HAS_LETTER.test(words)) {
              context.report({
                node: arg,
                messageId: 'alert',
                data: { method: callee.property.name },
              });
            }
          }
        }
      },
    };
  },
};

/** The plugin object for the flat config (CommonJS: Jest loads it too, test/i18n-lint.test.ts). */
module.exports = { rules: { 'no-literal-ui-string': noLiteralUiString } };
