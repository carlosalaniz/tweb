// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  type TiptapEditorInternals,
  findEntity,
  typeTextThroughEditorView
} from '@/tests/helpers/chatInputEditorHarness';
import {Editor, type JSONContent} from '@tiptap/core';
import {undoNoScroll} from '@tiptap/pm/history';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {TextSelection} from '@tiptap/pm/state';
import createChatInputEditor from '@components/chat/inputEditor';
import {CHAT_INPUT_EXTENSIONS, TIPTAP_BASE_EXTENSIONS} from '@components/chat/inputEditor/extensions';
import type {ChatInputEditor, ChatInputFormatting} from '@components/chat/inputEditor/types';
import {getInstantViewHeadingPresentation, instantViewStyles} from '@components/instantViewFormatting';
import type {MarkdownType} from '@helpers/dom/getRichElementValue';

const SELECTED = 'selected';
const paragraph = (text: string): JSONContent => ({type: 'paragraph', content: [{type: 'text', text}]});
const text = (value: string): JSONContent[] => [{type: 'text', text: value}];

const CONTEXTS: Record<string, JSONContent> = {
  paragraph: paragraph(SELECTED),
  tableCell: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle'},
    {type: 'table', content: [{type: 'tableRow', content: [
      {type: 'tableCell', content: [paragraph(SELECTED)]},
      {type: 'tableCell', content: [paragraph('next')]}
    ]}]}
  ]},
  tableHeader: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle'},
    {type: 'table', content: [{type: 'tableRow', content: [
      {type: 'tableHeader', content: [paragraph(SELECTED)]},
      {type: 'tableHeader', content: [paragraph('next')]}
    ]}]}
  ]},
  tableTitle: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle', content: text(SELECTED)},
    {type: 'table', content: [{type: 'tableRow', content: [{type: 'tableCell', content: [paragraph('cell')]}]}]}
  ]},
  detailsSummary: {type: 'details', attrs: {open: true}, content: [
    {type: 'detailsSummary', content: text(SELECTED)},
    {type: 'detailsBody', content: [paragraph('body')]}
  ]},
  pullquote: {type: 'pullquote', content: [{type: 'pullquoteText', content: text(SELECTED)}]},
  codeBlock: {type: 'codeBlock', content: text(SELECTED)},
  listItem: {type: 'orderedList', content: [{type: 'listItem', content: [paragraph(SELECTED)]}]},
  blockquote: {type: 'blockquote', content: [paragraph(SELECTED)]}
};
type Context = keyof typeof CONTEXTS;

const ALL: ChatInputFormatting[] = [
  'bulletList', 'buttonRow', 'codeBlock', 'details', 'divider', 'footer',
  'heading', 'inlineButton', 'math', 'orderedList', 'pullquote', 'taskList'
];
const TEXT_ONLY: ChatInputFormatting[] = ['inlineButton', 'math'];
const AVAILABLE: Record<Context, ChatInputFormatting[]> = {
  paragraph: ALL,
  tableCell: TEXT_ONLY,
  tableHeader: TEXT_ONLY,
  tableTitle: TEXT_ONLY,
  detailsSummary: TEXT_ONLY,
  pullquote: TEXT_ONLY,
  codeBlock: ALL.filter((type) => !TEXT_ONLY.includes(type) && type !== 'codeBlock'),
  listItem: ALL.filter((type) => !['details', 'footer', 'pullquote'].includes(type)),
  blockquote: ALL.filter((type) => !['details', 'footer', 'pullquote'].includes(type))
};

const CONVERSIONS: [ChatInputFormatting, (editor: ChatInputEditor) => boolean][] = [
  ['bulletList', (editor) => editor.toggleBulletList()],
  ['codeBlock', (editor) => editor.insertCodeBlock()],
  ['details', (editor) => editor.insertDetails()],
  ['footer', (editor) => editor.insertFooter()],
  ['heading', (editor) => editor.toggleHeading(2)],
  ['orderedList', (editor) => editor.toggleOrderedList()],
  ['pullquote', (editor) => editor.insertPullquote()],
  ['taskList', (editor) => editor.toggleTaskList()]
];

function mountSelected(
  mountEditor: ReturnType<typeof useChatInputEditorHarness>['mountEditor'],
  block: JSONContent
) {
  const {editor} = mountEditor();
  const tiptap = (editor as TiptapEditorInternals).editor;
  editor.setDocument({type: 'doc', content: [block, {type: 'paragraph'}]});
  let from = -1;
  tiptap.state.doc.descendants((node: ProseMirrorNode, position: number) => {
    if(from < 0 && node.isText && node.text === SELECTED) from = position;
  });
  tiptap.view.dispatch(tiptap.state.tr.setSelection(
    TextSelection.create(tiptap.state.doc, from, from + SELECTED.length)
  ));
  return {editor, tiptap};
}

describe('Tiptap chat input editor: Formatting', () => {
  const {editors, mountEditor, selectAllText, applyToText} = useChatInputEditorHarness();

  test.each([
    ['bold', 'messageEntityBold'],
    ['spoiler', 'messageEntitySpoiler'],
    ['highlight', 'messageEntityHighlight'],
    ['subscript', 'messageEntitySubscript'],
    ['superscript', 'messageEntitySuperscript'],
    ['monospace', 'messageEntityCode']
  ] as const)('applies %s markup', (type, entityType) => {
    const richValue = applyToText(type);

    expect(richValue.value).toBe('sample');
    expect(findEntity(richValue.entities, entityType)).toMatchObject({offset: 0, length: 6});
  });

  test('applies links and dates with their Telegram attributes', () => {
    const linked = applyToText('link', {href: 'https://example.com/path'});
    expect(findEntity(linked.entities, 'messageEntityTextUrl')).toEqual({
      _: 'messageEntityTextUrl',
      offset: 0,
      length: 6,
      url: 'https://example.com/path'
    });

    const tonsite = applyToText('link', {href: 'tonsite://foundation.ton'});
    expect(findEntity(tonsite.entities, 'messageEntityTextUrl')).toEqual({
      _: 'messageEntityTextUrl',
      offset: 0,
      length: 6,
      url: 'tonsite://foundation.ton'
    });

    const dated = applyToText('date', {dateSuffix: '1784635200'});
    expect(findEntity(dated.entities, 'messageEntityFormattedDate')).toEqual({
      _: 'messageEntityFormattedDate',
      offset: 0,
      length: 6,
      date: 1784635200,
      pFlags: {}
    });
  });

  test('updates only the link mark when its displayed rich text is unchanged', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('Before example after', [{
      _: 'messageEntityBold',
      length: 7,
      offset: 7
    }, {
      _: 'messageEntityTextUrl',
      length: 7,
      offset: 7,
      url: 'https://example.com'
    }]);
    editor.restoreSelection({from: 10, to: 10}, false);
    const selected = editor.getSelectedLink();
    expect(selected).toBeDefined();

    expect(editor.updateLinkRange(
      selected!.from,
      selected!.to,
      'https://telegram.org'
    )).toBe(true);
    const value = editor.getRichValue();
    expect(value.value).toBe('Before example after');
    expect(value.entities).toEqual(expect.arrayContaining([{
      _: 'messageEntityBold',
      length: 7,
      offset: 7
    }, {
      _: 'messageEntityTextUrl',
      length: 7,
      offset: 7,
      url: 'https://telegram.org'
    }]));
  });

  test('keeps subscript and superscript mutually exclusive', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('sample');
    selectAllText(editor, 6);

    expect(editor.applyMarkup({type: 'subscript'})).toBe(true);
    expect(editor.getMarkupState('subscript').fully).toBe(true);
    expect(editor.applyMarkup({type: 'superscript'})).toBe(true);

    expect(editor.getMarkupState('subscript').partly).toBe(false);
    expect(editor.getMarkupState('superscript').fully).toBe(true);
    expect(editor.getRichValue().entities).toEqual([{
      _: 'messageEntitySuperscript',
      offset: 0,
      length: 6
    }]);
  });

  test('uses the rich bubble CSS module class on the editor root and every heading level', () => {
    const {editor, input} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: ([1, 2, 3, 4, 5, 6] as const).map((level) => ({
        type: 'heading',
        attrs: {level},
        content: [{type: 'text', text: `Heading ${level}`}]
      }))
    });

    expect(input.classList.contains(instantViewStyles.RichMessage)).toBe(true);
    expect(input.classList.contains(instantViewStyles.RichText)).toBe(true);
    expect(input.classList.contains(instantViewStyles.Blocks)).toBe(true);
    const headings = Array.from(input.querySelectorAll<HTMLElement>('.chat-input-heading'));
    expect(headings).toHaveLength(6);
    headings.forEach((heading, index) => {
      const level = index + 1 as 1 | 2 | 3 | 4 | 5 | 6;
      const presentation = getInstantViewHeadingPresentation(level);
      expect(heading.tagName.toLowerCase()).toBe(presentation.tag);
      expect(Array.from(heading.classList)).toEqual(expect.arrayContaining(
        presentation.class.split(' ').filter(Boolean)
      ));
      expect(heading.classList.contains(instantViewStyles[`HeadingH${level}`])).toBe(true);
      expect(heading.classList.contains('text-bold')).toBe(true);
    });
  });

  test('toggles every heading level back to a paragraph through the public editor API', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('Heading');
    editor.focusAtEnd(false);

    ([1, 2, 3, 4, 5, 6] as const).forEach((level) => {
      expect(editor.toggleHeading(level)).toBe(true);
      expect(editor.getDocument().content?.[0]).toMatchObject({
        type: 'heading',
        attrs: {level}
      });
      expect(editor.toggleHeading(level)).toBe(true);
      expect(editor.getDocument().content?.[0].type).toBe('paragraph');
    });
  });

  test.each([
    ['highlight', 'messageEntityHighlight', 'textMarked'],
    ['subscript', 'messageEntitySubscript', 'textSubscript'],
    ['superscript', 'messageEntitySuperscript', 'textSuperscript']
  ] as const)('routes authored %s through a native rich message', (type, entityType, richTextType) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('sample');
    selectAllText(editor, 6);

    expect(editor.applyMarkup({type})).toBe(true);
    expect(findEntity(editor.getRichValue().entities, entityType)).toBeDefined();
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();
    expect(editor.getRichMessage()?.input).toMatchObject({
      _: 'inputRichMessage',
      blocks: [{
        _: 'pageBlockParagraph',
        text: {_: richTextType}
      }]
    });
  });

  test.each([
    [{
      _: 'messageEntityFormattedDate',
      offset: 0,
      length: 4,
      date: 1784635200,
      pFlags: {}
    }],
    [{
      _: 'messageEntityMentionName',
      offset: 0,
      length: 4,
      user_id: 1 as UserId
    }]
  ] as const)('does not extend a semantic mark when typing at its right boundary', (entity) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('mark', [entity]);
    editor.focusAtEnd(false);
    expect(editor.replaceSelection('x')).toBe(true);

    const richValue = editor.getRichValue(true, false);
    expect(richValue.value).toBe('markx');
    expect(richValue.entities).toEqual([entity]);
  });

  test.each([
    {
      label: 'pure task',
      document: {
        type: 'doc',
        content: [{
          type: 'taskList',
          content: [{
            type: 'taskItem',
            attrs: {checked: false},
            content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
          }]
        }]
      }
    },
    {
      label: 'mixed bullet',
      document: {
        type: 'doc',
        content: [{
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{type: 'paragraph', content: [{type: 'text', text: 'plain'}]}]
            },
            {
              type: 'listItem',
              attrs: {checkbox: true, checked: false},
              content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
            }
          ]
        }]
      }
    },
    {
      label: 'ordered checkbox',
      document: {
        type: 'doc',
        content: [{
          type: 'orderedList',
          attrs: {start: 3},
          content: [{
            type: 'listItem',
            attrs: {checkbox: true, checked: false},
            content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
          }]
        }]
      }
    }
  ])('renders $label with StaticCheckbox and makes checking undoable', ({document}) => {
    const {editor, input} = mountEditor();
    expect(editor.setDocument(document)).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const button = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .find((element) => !element.hidden);
    const checkbox = button?.firstElementChild as HTMLElement;
    const listItem = button?.closest('li');

    expect(button).toBeTruthy();
    expect(listItem).toBeTruthy();
    expect(button?.getAttribute('role')).toBe('checkbox');
    expect(button?.getAttribute('aria-checked')).toBe('false');
    expect(checkbox?.classList.contains(instantViewStyles.TaskCheckbox)).toBe(true);
    expect(checkbox?.querySelector('svg use')?.getAttribute('href')).toBe('#check');

    const initialClassName = listItem?.className;
    const focusEditor = vi.spyOn(tiptap.view, 'focus');
    button?.focus();
    button?.click();
    expect(focusEditor).not.toHaveBeenCalled();
    expect(listItem?.className).toBe(initialClassName);
    expect(button?.getAttribute('aria-checked')).toBe('true');
    let checked = false;
    tiptap.state.doc.descendants((node) => {
      if(node.type.name === 'taskItem' || node.attrs.checkbox === true) {
        checked = !!node.attrs.checked;
        return false;
      }
    });
    expect(checked).toBe(true);

    expect(undoNoScroll(tiptap.state, tiptap.view.dispatch)).toBe(true);
    checked = true;
    tiptap.state.doc.descendants((node) => {
      if(node.type.name === 'taskItem' || node.attrs.checkbox === true) {
        checked = !!node.attrs.checked;
        return false;
      }
    });
    expect(checked).toBe(false);
    expect(button?.getAttribute('aria-checked')).toBe('false');
    expect(listItem?.className).toBe(initialClassName);

    button?.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1
    }));
    expect(focusEditor).toHaveBeenCalledOnce();
    expect(listItem?.className).toBe(initialClassName);
  });

  test('types a visual checklist through real text-input rules and uses the configured newline', () => {
    const input = document.createElement('div');
    input.className = 'input-message-input';
    document.body.append(input);
    const send = vi.fn();
    const editor = createChatInputEditor(input, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey,
      onKeyDown: (event) => {
        if(event.key !== 'Enter' || event.shiftKey) return false;
        send();
        return true;
      }
    });
    editors.push(editor);
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.focusAtEnd(false);

    typeTextThroughEditorView(tiptap, '- [ ] first');
    expect(tiptap.getJSON().content?.[0]).toMatchObject({
      type: 'bulletList',
      content: [{type: 'listItem', attrs: {checkbox: true, checked: false}}]
    });
    let buttons = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .filter((element) => !element.hidden);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].firstElementChild?.classList.contains(instantViewStyles.TaskCheckbox)).toBe(true);

    input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey: true
    }));

    expect(send).not.toHaveBeenCalled();
    expect(tiptap.getJSON().content?.[0].content).toMatchObject([
      {type: 'listItem', attrs: {checkbox: true, checked: false}},
      {type: 'listItem', attrs: {checkbox: true, checked: false}}
    ]);
    buttons = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .filter((element) => !element.hidden);
    expect(buttons).toHaveLength(2);
  });
});

describe('Tiptap chat input editor: formatting availability', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const mountContext = (context: Context) => mountSelected(mountEditor, CONTEXTS[context]);
  const topLevel = (tiptap: TiptapEditorInternals['editor']) => Array.from(
    {length: tiptap.state.doc.childCount},
    (_value, index) => tiptap.state.doc.child(index).type.name
  );

  test.each(Object.keys(CONTEXTS) as Context[])('offers only what fits in a %s', (context) => {
    const {editor} = mountContext(context);
    expect(ALL.filter((type) => editor.canApplyFormatting(type))).toEqual(AVAILABLE[context]);
  });

  const parityCases = (Object.keys(CONTEXTS) as Context[]).flatMap((context) => (
    CONVERSIONS.map(([type, run]) => [context, type, run] as const)
  ));
  test.each(parityCases)('in a %s, %s is offered exactly where it changes the document', (context, type, run) => {
    const {editor, tiptap} = mountContext(context);
    const available = editor.canApplyFormatting(type);
    const before = tiptap.state.doc;
    run(editor);
    expect(!tiptap.state.doc.eq(before)).toBe(available);
  });

  test.each([
    ['tableCell', 'chatTableWrapper'],
    ['tableTitle', 'chatTableWrapper'],
    ['detailsSummary', 'details'],
    ['pullquote', 'pullquote']
  ] as const)('a block inserted from a %s goes after its container instead of splitting it', (context, container) => {
    for(const [node, insert] of [
      ['richDivider', (editor: ChatInputEditor) => editor.insertDivider()],
      ['buttonRow', (editor: ChatInputEditor) => editor.insertRichButton({
        action: 'copy',
        copyText: 'value',
        separateLine: true,
        text: 'Copy'
      })]
    ] as const) {
      const {editor, tiptap} = mountContext(context);
      expect(insert(editor)).toBe(true);
      expect(topLevel(tiptap).slice(0, 2)).toEqual([container, node]);
      expect(topLevel(tiptap).filter((name) => name === container)).toHaveLength(1);
    }
  });

  const MARKUP: MarkdownType[] = ['bold', 'italic', 'monospace', 'link', 'spoiler', 'quote'];
  test.each([
    ['paragraph', MARKUP],
    ['tableCell', MARKUP.filter((type) => type !== 'quote')],
    ['tableHeader', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['tableTitle', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['pullquote', MARKUP.filter((type) => type !== 'quote' && type !== 'italic')],
    ['detailsSummary', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['codeBlock', []],
    ['listItem', MARKUP]
  ] as const)('the selection tooltip offers in a %s only %j', (context, expected) => {
    const {editor} = mountContext(context);
    expect(MARKUP.filter((type) => editor.canApplyMarkup(type))).toEqual(expected);
  });
});

describe('Tiptap chat input editor: a mark a block draws already', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const word = (marks?: JSONContent['marks']): JSONContent[] => [{type: 'text', text: SELECTED, marks}];
  const BLOCKS: [string, 'bold' | 'italic', (marks?: JSONContent['marks']) => JSONContent][] = [
    ['header cell', 'bold', (marks) => ({type: 'chatTableWrapper', content: [
      {type: 'chatTableTitle'},
      {type: 'table', content: [{type: 'tableRow', content: [
        {type: 'tableHeader', content: [{type: 'paragraph', content: word(marks)}]}
      ]}]}
    ]})],
    ['heading', 'bold', (marks) => ({type: 'heading', attrs: {level: 3}, content: word(marks)})],
    ['details summary', 'bold', (marks) => ({type: 'details', attrs: {open: true}, content: [
      {type: 'detailsSummary', content: word(marks)},
      {type: 'detailsBody', content: [paragraph('body')]}
    ]})],
    ['quote author', 'bold', (marks) => ({type: 'blockquote', content: [paragraph('quote'), {type: 'blockquoteCaption', content: word(marks)}]})],
    ['pullquote author', 'bold', (marks) => ({type: 'pullquote', content: [{type: 'pullquoteText', content: text('quote')}, {type: 'pullquoteCaption', content: word(marks)}]})],
    ['pullquote', 'italic', (marks) => ({type: 'pullquote', content: [{type: 'pullquoteText', content: word(marks)}]})]
  ];

  for(const [name, mark, block] of BLOCKS) for(const pasted of [false, true]) {
    test(`offers no ${mark} in a ${name}${pasted ? ', over pasted text that has it' : ''}`, () => {
      const {editor, tiptap} = mountSelected(mountEditor, block(pasted ? [{type: mark}] : undefined));
      const before = tiptap.state.doc;
      expect(editor.canApplyMarkup(mark)).toBe(false);
      expect(editor.applyMarkup({type: mark})).toBe(false);
      expect(tiptap.state.doc.eq(before)).toBe(true);
      expect(editor.applyMarkup({type: 'underline'})).toBe(true);
    });
  }
});

describe('Tiptap chat input editor: markup over marked text', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const marked = (mark: {type: string, attrs?: Record<string, unknown>}): JSONContent => ({
    type: 'paragraph',
    content: [{type: 'text', text: SELECTED, marks: [mark]}]
  });

  test.each([
    ['inline code', {type: 'code'}, ['bold', 'italic', 'link']],
    ['a date', {type: 'formattedDate', attrs: {date: 1700000000, pFlags: {}}}, ['bold', 'italic', 'link']],
    ['superscript', {type: 'superscript'}, ['subscript']]
  ] as const)('offers what applies over %s, and applies it', (_name, mark, types) => {
    for(const type of types) {
      const {editor, tiptap} = mountSelected(mountEditor, marked({...mark}));
      expect(editor.canApplyMarkup(type), type).toBe(true);
      expect(editor.applyMarkup({type, href: type === 'link' ? 'https://example.com' : undefined}), type).toBe(true);
      expect(tiptap.isActive(type), type).toBe(true);
    }
  });
});

describe('chat input editor link mark', () => {
  const editors: Editor[] = [];

  const parse = (html: string) => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      content: html,
      element,
      extensions: [...TIPTAP_BASE_EXTENSIONS, ...CHAT_INPUT_EXTENSIONS],
      injectCSS: false
    });
    editors.push(editor);
    return editor;
  };

  const linkedText = (editor: Editor) => {
    const parts: string[] = [];
    editor.state.doc.descendants((node) => {
      if(!node.isText) return;
      parts.push(`${node.text}:${node.marks.some((mark) => mark.type.name === 'link') ? 'linked' : 'plain'}`);
    });
    return parts;
  };

  afterEach(() => {
    editors.splice(0).forEach((editor) => editor.destroy());
    document.body.replaceChildren();
  });

  test('renders the anchor attributes the clipboard and Instant View expect', () => {
    const html = parse('<p><a href="https://telegram.org/">probe</a></p>').getHTML();
    expect(html).toContain('href="https://telegram.org/"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  test('a pasted link keeps its address and nothing else of the page\'s', () => {
    const editor = parse('<p>probe</p>');
    editor.view.pasteHTML(
      '<p><a href="https://telegram.org/" class="hide btn-menu-overlay" title="tip" target="_self" rel="opener">probe</a></p>',
      new Event('paste') as ClipboardEvent
    );

    const anchor = editor.view.dom.querySelector('a')!;
    expect(anchor.getAttributeNames().sort()).toEqual(['href', 'rel', 'target']);
    expect(anchor.getAttribute('href')).toBe('https://telegram.org/');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');

    const marks: Record<string, unknown>[] = [];
    editor.state.doc.descendants((node) => {
      node.marks.forEach((mark) => mark.type.name === 'link' && marks.push(mark.attrs));
    });
    expect(marks).toEqual([{href: 'https://telegram.org/', richAnchorName: null}]);
  });

  test.each(['file:///etc/passwd', 'blob:https://web.telegram.org/1234'])(
    'drops a pasted link with href %s',
    (href) => {
      const editor = parse(`<p><a href="${href}">probe</a></p>`);
      expect(linkedText(editor)).toEqual(['probe:plain']);
    }
  );
});
