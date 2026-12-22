import {InputRule, Mark, getMarksBetween, markPasteRule, mergeAttributes} from '@tiptap/core';
import type {Mark as ProseMirrorMark, MarkType} from '@tiptap/pm/model';
import {
  Bold,
  starPasteRegex as doubleStarPasteRegex,
  underscorePasteRegex as doubleUnderscorePasteRegex
} from '@tiptap/extension-bold';
import {Italic} from '@tiptap/extension-italic';
import {Strike} from '@tiptap/extension-strike';
import {Underline} from '@tiptap/extension-underline';
import classNames from '@helpers/string/classNames';
import escapeRegExp from '@helpers/string/escapeRegExp';
import {isAllowedLinkHref} from '@helpers/string/normalizeLinkUrl';
import {
  MARKDOWN_ADDRESS,
  MARKDOWN_LINK,
  MARKDOWN_MARKER_EDGE,
  URL_PROTOCOL_REG_EXP_PART,
  URL_REG_EXP
} from '@lib/richTextProcessor';
import {linkUrl} from '@components/chat/inputEditor/markdownPaste';

// The marks' keys are Ctrl (Cmd on a Mac) and the letter, nothing more. Tiptap also binds the capital
// letter, which ProseMirror's keymap matches with Shift held — Ctrl+Shift+B is the browser's bookmarks bar,
// Ctrl+Shift+I its DevTools — and strikethrough to Ctrl+Shift+S, a screenshot in Firefox: strikethrough is
// Ctrl+S on a selection (handleMarkdownShortcut). A capital from Caps Lock still finds the lowercase binding
// by the key's code.

// Typed and pasted markdown is Telegram's, not CommonMark's: `**` is bold and `__` italic, as in
// every official client and in the parser a sent message goes through (MARKDOWN_ENTITIES), and a
// single `*` or `_` marks nothing. Tiptap's own rules read `__` as bold and `*` / `_` as italic.

/**
 * Text of these marks takes no Markdown typed or pasted into it: code has none, a code span would show through a
 * spoiler, and in a link or a mention it would take the address off its text.
 */
export const keepsMarkdownText = ({type}: ProseMirrorMark) => (
  type.spec.code || type.name === 'spoiler' || type.name === 'link' || type.name === 'mentionName'
);

// text of a mark this one cannot go on (a date), or may not, keeps the Markdown round it; bold goes round code
const refusesMark = (mark: ProseMirrorMark, type: MarkType) => (
  mark.type !== type && !mark.type.spec.code && (
    mark.type.excludes(type) ||
    type.spec.code && keepsMarkdownText(mark) ||
    type.name === 'link' && mark.type.name === 'mentionName'
  )
);

// what is before a character of code still being typed, or of a `[text](address)`'s address
const LITERAL_SO_FAR = new RegExp(
  String.raw`(?:(?<=^|${MARKDOWN_MARKER_EDGE})(?:\x60(?!\x60)[^\x60\n]*|\x60{3}(?:(?!\x60{3})[^\n])*)|\]\((?:[^()\s]|\([^()\s]*\))*(?:\([^()\s]*)?)$`
);
const ADDRESS_SO_FAR = new RegExp(MARKDOWN_ADDRESS + '$');

/**
 * Applies the mark once the Markdown in `pattern` (its first group is the text) is typed to its end. Not Tiptap's
 * markInputRule, which refuses text with code in it: as in pasted Markdown, bold goes round the code, and in a spoiler or
 * a link the code is their text. No attributes leave the text as typed.
 */
function markdownInputRule(
  pattern: RegExp,
  type: MarkType,
  getAttributes: (match: RegExpMatchArray) => Record<string, any> | undefined
) {
  return new InputRule({
    find: (typed) => {
      const match = typed.match(pattern);
      const before = match && typed.slice(0, match.index);
      if(!match || LITERAL_SO_FAR.test(before!) || ADDRESS_SO_FAR.test(before!)) return null;
      const data = getAttributes(match);
      return data ? {index: match.index!, text: match[0], replaceWith: match[1], data} : null;
    },
    handler: ({state: {tr, schema, storedMarks, selection}, range, match: [markdown, text], match: {data}}) => {
      const from = range.from + markdown.indexOf(text), to = from + text.length;
      // the end of the text came with its closing marker at once (a keyboard's replacement) and is not in the field yet
      if(to > selection.from) return null;
      if(getMarksBetween(range.from, range.to, tr.doc).some(({mark}) => refusesMark(mark, type))) return null;
      // an opening marker in code is the code's
      const {code} = schema.marks;
      if(code && tr.doc.rangeHasMark(range.from, from, code)) return null;

      // what is typed next goes on as before the closing marker, not as the text's own end (`**a `b`** c`)
      const typing = storedMarks ?? selection.$from.marks();
      if(code && (type.name === 'spoiler' || type.name === 'link')) tr.removeMark(from, to, code);
      tr.addMark(from, to, type.create(data))
      .delete(to, range.to)
      .delete(range.from, from)
      .setStoredMarks(typing)
      .removeStoredMark(type);
    }
  });
}

// a marker opens, and holds no other opening one, as in the sent message's parser (MARKDOWN_REG_EXP); next to more of its
// characters (`***a***`) it is text, as in tdesktop
function markerInputRule(marker: string, type: MarkType) {
  const m = escapeRegExp(marker), character = escapeRegExp(marker[0]), edge = MARKDOWN_MARKER_EDGE;
  return markdownInputRule(new RegExp(
    String.raw`(?<=^|${edge})${m}(?!${character}|\s+${m})((?:(?!${edge}${m}(?!${edge}|$))[^\n])+?)${m}$`
  ), type, ({input, 1: text}) => {
    // `**/*.ts, **` is the second glob of a list
    const opensAnother = /[\s(]$/.test(text) && text.includes(marker[0]);
    return opensAnother || !type.spec.code && LITERAL_SO_FAR.test(input!.slice(0, -marker.length)) ? undefined : {};
  });
}

export const ChatBold = Bold.extend({
  addKeyboardShortcuts() {
    return {'Mod-b': () => this.editor.commands.toggleBold()};
  },

  addInputRules() {
    return [markerInputRule('**', this.type)];
  },

  addPasteRules() {
    return [markPasteRule({find: doubleStarPasteRegex, type: this.type})];
  }
});

export const ChatItalic = Italic.extend({
  addKeyboardShortcuts() {
    return {'Mod-i': () => this.editor.commands.toggleItalic()};
  },

  addInputRules() {
    return [markerInputRule('__', this.type)];
  },

  addPasteRules() {
    return [markPasteRule({find: doubleUnderscorePasteRegex, type: this.type})];
  }
});

export const ChatUnderline = Underline.extend({
  addKeyboardShortcuts() {
    return {'Mod-u': () => this.editor.commands.toggleUnderline()};
  }
});

export const ChatStrike = Strike.extend({
  addKeyboardShortcuts() {
    return {};
  },

  addInputRules() {
    return [markerInputRule('~~', this.type)];
  }
});

const DATE_FLAGS = [
  'relative',
  'short_time',
  'long_time',
  'short_date',
  'long_date',
  'day_of_week'
];

export const ChatInlineCode = Mark.create({
  name: 'code',
  excludes: 'bold italic underline strike subscript superscript highlight spoiler link mentionName formattedDate code',
  code: true,
  exitable: true,

  parseHTML() {
    return [
      {tag: 'code'},
      {tag: '[data-markup*="monospace"]'}
    ];
  },

  renderHTML({HTMLAttributes}) {
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'is-markup',
      'data-markup': 'markup-monospace',
      'style': 'font-family: markup-monospace'
    }), 0];
  },

  addInputRules() {
    return [markerInputRule('`', this.type)];
  }
});

export const ChatSpoiler = Mark.create({
  name: 'spoiler',
  inclusive: false,

  parseHTML() {
    return [
      {tag: '[data-markup*="spoiler"]'},
      {tag: '[data-spoiler]'},
      {tag: 'tg-spoiler'},
      {tag: '.tg-spoiler'},
      {tag: '.spoiler-text'}
    ];
  },

  renderHTML({HTMLAttributes}) {
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'is-markup',
      'data-markup': 'markup-spoiler',
      'data-spoiler': '',
      'style': 'font-family: markup-spoiler'
    }), 0];
  },

  addInputRules() {
    return [markerInputRule('||', this.type)];
  }
});

export const ChatHighlight = Mark.create({
  name: 'highlight',
  excludes: 'code formattedDate',

  parseHTML() {
    return [{tag: 'mark'}, {tag: '[data-highlight]'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['mark', mergeAttributes(HTMLAttributes, {
      'class': classNames('text-highlight', 'chat-input-highlight'),
      'data-highlight': ''
    }), 0];
  }
});

export const ChatFormattedDate = Mark.create({
  name: 'formattedDate',
  excludes: 'bold italic underline strike subscript superscript highlight spoiler link mentionName code formattedDate',
  inclusive: false,

  addAttributes() {
    return {
      date: {default: 0, rendered: false},
      pFlags: {default: {}, rendered: false}
    };
  },

  parseHTML() {
    return [{
      tag: '[data-date]',
      getAttrs: (element) => {
        const flags = new Set((element.getAttribute('data-date-flags') || '').split(','));
        const pFlags = Object.fromEntries(DATE_FLAGS.filter((flag) => flags.has(flag)).map((flag) => [flag, true]));
        return {
          date: Number(element.getAttribute('data-date')) || 0,
          pFlags
        };
      }
    }, {
      tag: 'time[datetime]',
      getAttrs: (element) => {
        const milliseconds = Date.parse(element.getAttribute('datetime') || '');
        return Number.isFinite(milliseconds) ? {
          date: Math.floor(milliseconds / 1000),
          pFlags: {}
        } : false;
      }
    }];
  },

  renderHTML({mark, HTMLAttributes}) {
    const flags = DATE_FLAGS.filter((flag) => mark.attrs.pFlags?.[flag]);
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'formatted-date is-markup',
      'data-date': `${mark.attrs.date}`,
      'data-date-flags': flags.join(','),
      'data-markup': 'markup-date',
      'style': 'font-family: markup-date'
    }), 0];
  }
});

export const ChatMentionName = Mark.create({
  name: 'mentionName',
  inclusive: false,

  addAttributes() {
    return {
      userId: {default: 0, rendered: false}
    };
  },

  parseHTML() {
    return [{
      tag: 'a.follow[data-follow]',
      // ahead of the link's `a[href]`: a mention's href is the user id, and as a link it would be one to "#42"
      priority: 51,
      getAttrs: (element) => {
        const follow = element.getAttribute('data-follow');
        return follow && /^\d+$/.test(follow) && +follow ? {userId: follow} : false;
      }
    }];
  },

  renderHTML({mark, HTMLAttributes}) {
    return ['a', mergeAttributes(HTMLAttributes, {
      'class': 'follow',
      'data-follow': `${mark.attrs.userId}`,
      'href': `#${mark.attrs.userId}`
    }), 0];
  }
});

export const ChatSubscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript code formattedDate',

  parseHTML() {
    return [{tag: 'sub'}, {style: 'vertical-align=sub'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['sub', mergeAttributes(HTMLAttributes, {class: 'chat-input-subscript'}), 0];
  }
});

export const ChatSuperscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript code formattedDate',

  parseHTML() {
    return [{tag: 'sup'}, {style: 'vertical-align=super'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['sup', mergeAttributes(HTMLAttributes, {class: 'chat-input-superscript'}), 0];
  }
});

/**
 * Only the schema of `@tiptap/extension-link` is used. The href whitelist must stay: it stops a pasted
 * `<a href="javascript:…">` from becoming a link. It keeps upstream's contract of letting relative
 * hrefs through (see `chatInputEditorUpstreamContracts`).
 */
const LINK_HTML_ATTRIBUTES = {
  rel: 'noopener noreferrer nofollow',
  target: '_blank'
};

const STARTS_WITH_HOST = new RegExp(String.raw`^(?![^/?#]*@)` + URL_REG_EXP.slice(URL_PROTOCOL_REG_EXP_PART.length), 'i');

export const ChatLink = Mark.create({
  name: 'link',
  priority: 1000,
  keepOnSplit: false,
  exitable: true,
  inclusive: false,

  addAttributes() {
    return {
      // * the address only: Tiptap reads every declared attribute off a pasted `<a>` and puts it back on the one it
      // * draws, where a page's `class` is styled by the app's sheets (`hide` keeps the text out of sight, and it is
      // * still sent); `rel` and `target` are the constants `renderHTML` sets
      href: {default: null}
    };
  },

  parseHTML() {
    return [{
      tag: 'a[href]',
      getAttrs: (element) => (
        typeof(element) !== 'string' && isAllowedLinkHref(element.getAttribute('href')) ? null : false
      )
    }];
  },

  renderHTML({HTMLAttributes}) {
    return ['a', mergeAttributes(
      LINK_HTML_ATTRIBUTES,
      isAllowedLinkHref(HTMLAttributes.href) ? HTMLAttributes : {...HTMLAttributes, href: ''}
    ), 0];
  },

  // the address may go without its scheme, but not without its host: `/help` would lead to another site. One a rich
  // message cannot carry stays text
  addInputRules() {
    return [markdownInputRule(new RegExp(MARKDOWN_LINK + '$'), this.type, ({2: address}) => {
      const href = linkUrl(STARTS_WITH_HOST.test(address) ? 'https://' + address : address);
      return href ? {href} : undefined;
    })];
  }
});
