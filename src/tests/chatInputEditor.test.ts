// @vitest-environment ./src/tests/domEnv.ts
import {useChatInputEditorHarness, TiptapEditorInternals, findEntity, tableDocument} from '@/tests/helpers/chatInputEditorHarness';
import DictationWriter from '@components/chat/dictation/dictationWriter';
import createChatInputEditor from '@components/chat/inputEditor';
import {CHAT_INPUT_EXTENSIONS, PLAIN_MESSAGE_EXTENSIONS, TIPTAP_BASE_EXTENSIONS} from '@components/chat/inputEditor/extensions';
import {PLAIN_MESSAGE_MARK_NAMES, PLAIN_MESSAGE_NODE_NAMES} from '@components/chat/inputEditor/plainSchema';
import reloadChatInputEditor, {createChatInputEditorReloadScheduler} from '@components/chat/inputEditor/reload';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {createRichMediaPreviewUrl} from '@components/chat/inputEditor/mediaPreviewUrl';
import preserveEditorSelectionOnToolbarButton, {
  isEditorSelectionPreservingTarget
} from '@components/chat/inputEditor/toolbarButton';
import type {ChatInputEditorInputEvent} from '@components/chat/inputEditor/types';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import getVerticalVisibilityAdjustment from '@helpers/dom/getVerticalVisibilityAdjustment';
import isRTL from '@helpers/string/isRTL';
import type {MessageEntity, PageBlock, Photo, RichMessage} from '@layer';

describe('Tiptap chat input editor: Core', () => {
  const {editors, mountEditor, mountInputFieldEditor, selectAllText} = useChatInputEditorHarness();

  test('mounts and registers on the same input element', () => {
    const parent = document.createElement('div');
    const input = document.createElement('div');
    parent.append(input);
    document.body.append(parent);

    const editor = createChatInputEditor(input);
    editors.push(editor);

    expect(editor.input).toBe(input);
    expect(parent.firstElementChild).toBe(input);
    expect(input.dataset.chatInputEditor).toBe('tiptap');
    expect(getChatInputEditor(input)).toBe(editor);
    expect(input.getAttribute('data-chat-input-editor')).toBe('tiptap');

    editor.destroy();
    expect(getChatInputEditor(input)).toBeUndefined();
    expect(input.dataset.chatInputEditor).toBeUndefined();
  });

  test('round-trips Telegram text and entities', () => {
    const {editor} = mountEditor();
    const text = 'bold spoiler link date\nquoted\nconst answer = 42;';
    const entities: MessageEntity[] = [
      {_: 'messageEntityBold', offset: 0, length: 4},
      {_: 'messageEntitySpoiler', offset: 5, length: 7},
      {_: 'messageEntityTextUrl', offset: 13, length: 4, url: 'https://example.com'},
      {
        _: 'messageEntityFormattedDate',
        offset: 18,
        length: 4,
        date: 1784635200,
        pFlags: {long_date: true}
      },
      {_: 'messageEntityBlockquote', offset: 23, length: 6, pFlags: {collapsed: true}},
      {_: 'messageEntityPre', offset: 30, length: 18, language: 'js'}
    ];

    editor.setTextWithEntities(text, entities);

    expect(editor.getRichValue(false, false)).toEqual({value: text, entities: [], caretPos: -1});
    expect(editor.getRichValue(true, false)).toEqual({value: text, entities, caretPos: -1});
  });

  test('exposes a legacy media caption only for plain-compatible editor content', () => {
    const {editor} = mountEditor();
    const entities: MessageEntity[] = [{_: 'messageEntityBold', offset: 6, length: 4}];
    editor.setTextWithEntities('plain bold', entities);
    expect(editor.getLegacyValueIfLossless()).toEqual({value: 'plain bold', entities});

    for(const text of ['- list item', '- [ ] pending', '1. [ ] ordered pending']) {
      editor.setTextWithEntities(text);
      expect(editor.getDocument().content?.[0].type).toBe('paragraph');
      expect(editor.getLegacyValueIfLossless()).toEqual({value: text, entities: []});
    }
    for(const type of ['bulletList', 'orderedList']) {
      editor.setDocument({type: 'doc', content: [{type, content: [{
        type: 'listItem',
        content: [{type: 'paragraph', content: [{type: 'text', text: 'item'}]}]
      }]}]});
      expect(editor.getMode()).toBe('rich');
      expect(editor.getLegacyValueIfLossless()).toBeUndefined();
    }

    const collapsedQuote: MessageEntity[] = [{
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 6,
      pFlags: {collapsed: true}
    }];
    editor.setTextWithEntities('Hidden', collapsedQuote);
    expect(editor.getDocument().content?.[0]).toMatchObject({
      type: 'blockquote',
      attrs: {collapsed: true}
    });
    expect(editor.getLegacyValueIfLossless()).toEqual({
      value: 'Hidden',
      entities: collapsedQuote
    });

    editor.setDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          {type: 'text', text: 'First'},
          {type: 'hardBreak'},
          {type: 'text', text: 'Second'}
        ]
      }]
    });
    expect(editor.getMode()).toBe('plain');
    expect(editor.getLegacyValueIfLossless()).toEqual({
      value: 'First\nSecond',
      entities: []
    });

    editor.setDocument({
      type: 'doc',
      content: [{type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Heading'}]}]
    });
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();
  });

  test('keeps a quote of paragraphs collapsed in a rich message and sends it collapsed as its paragraphs', () => {
    const {editor, input} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          attrs: {collapsed: true},
          content: [
            {type: 'paragraph', content: [{type: 'text', text: 'Hidden'}]},
            {type: 'paragraph', content: [{type: 'text', text: 'lines'}]}
          ]
        },
        {type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Heading'}]}
      ]
    });

    expect(editor.getMode()).toBe('rich');
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();
    expect(editor.getDocument().content?.[0]).toMatchObject({
      type: 'blockquote',
      attrs: {collapsed: true, rich: true}
    });
    expect(editor.getRichMessage().input.blocks[0]).toEqual({
      _: 'pageBlockBlockquoteBlocks',
      pFlags: {collapsed: true},
      blocks: [
        {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Hidden'}},
        {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'lines'}}
      ],
      caption: {_: 'textEmpty'}
    });
    const quote = input.querySelector<HTMLElement>('[data-chat-input-blockquote]')!;
    expect(quote.querySelector('.input-collapsible-quote')).not.toBeNull();
    expect(editor.toggleBlockquoteCollapsed(quote)).toBe(true);
    expect(editor.getRichMessage().input.blocks[0]).toMatchObject({_: 'pageBlockBlockquoteBlocks'});
    expect((editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockBlockquoteBlocks).pFlags).toEqual({});

    editor.setDocument({
      type: 'doc',
      content: [{
        type: 'blockquote',
        attrs: {collapsed: false},
        content: [{type: 'paragraph', content: [{type: 'text', text: 'Visible'}]}]
      }]
    });
    expect(editor.getMode()).toBe('plain');
  });

  test('keeps a rich quote that holds other blocks folded, and sends it folded', () => {
    const {editor, input} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          attrs: {collapsed: true},
          content: [{
            type: 'bulletList',
            content: [{type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text: 'Item'}]}]}]
          }]
        },
        {type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Heading'}]}
      ]
    });

    expect(editor.getMode()).toBe('rich');
    expect(editor.getDocument().content?.[0]).toMatchObject({
      type: 'blockquote',
      attrs: {collapsed: true, rich: true}
    });
    expect(editor.getRichMessage().input.blocks[0]).toMatchObject({
      _: 'pageBlockBlockquoteBlocks',
      pFlags: {collapsed: true},
      blocks: [{_: 'pageBlockList'}]
    });
    const quote = input.querySelector<HTMLElement>('[data-chat-input-blockquote]')!;
    expect(quote.querySelector('.input-collapsible-quote')).not.toBeNull();
    expect(quote.querySelector('.chat-input-quote-toggle')).not.toBeNull();
    expect(editor.toggleBlockquoteCollapsed(quote)).toBe(true);
    expect(editor.getDocument().content?.[0].attrs?.collapsed).toBe(false);
  });

  test('gives a foldable quote a real switch, which keeps its place and follows the quote', () => {
    const {editor, input} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: [{
        type: 'blockquote',
        attrs: {collapsed: false},
        content: [{type: 'paragraph', content: [{type: 'text', text: 'Long quote'}]}]
      }]
    });

    const toggle = input.querySelector<HTMLButtonElement>('blockquote > .chat-input-quote-toggle')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.type).toBe('button');
    expect(toggle.getAttribute('aria-label')).toBeTruthy();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    expect(editor.toggleBlockquoteCollapsed(toggle)).toBe(true);
    expect(editor.getDocument().content?.[0].attrs).toMatchObject({collapsed: true});
    expect(input.querySelector('blockquote > .chat-input-quote-toggle')).toBe(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(editor.getRichValue(true, false).value).toBe('Long quote');
  });

  test('switches quote representation with editor expansion and preserves authored quotes', () => {
    const {editor, input} = mountEditor();
    const quoteEntity: MessageEntity.messageEntityBlockquote = {
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 5,
      pFlags: {collapsed: true}
    };
    editor.setTextWithEntities('Quote', [quoteEntity]);

    expect(editor.getMode()).toBe('plain');
    expect(input.dataset.chatInputEditorMode).toBe('plain');
    expect(input.querySelector('[data-chat-input-blockquote-mode="rich"] [data-blockquote-caption-content]')).toBeNull();
    expect(editor.getLegacyValueIfLossless()).toEqual({
      value: 'Quote',
      entities: [quoteEntity]
    });

    editor.setExpanded(true);
    expect(editor.getMode()).toBe('rich');
    expect(input.dataset.chatInputEditorMode).toBe('rich');
    expect(editor.getDocument().content?.[0]).toMatchObject({
      type: 'blockquote',
      attrs: {collapsed: true, rich: true}
    });
    expect(input.querySelector('[data-blockquote-caption-content]')).not.toBeNull();
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();

    editor.setExpanded(false);
    expect(editor.getMode()).toBe('plain');
    expect(input.querySelector('[data-chat-input-blockquote-mode="rich"] [data-blockquote-caption-content]')).toBeNull();
    expect(editor.getLegacyValueIfLossless()).toEqual({
      value: 'Quote',
      entities: [quoteEntity]
    });

    editor.setExpanded(true);
    editor.restoreSelection({from: 2, to: 2}, false);
    expect(editor.setBlockquoteCaption('Author')).toBe(true);
    editor.setExpanded(false);
    expect(editor.getMode()).toBe('rich');
    expect(input.querySelector('[data-blockquote-caption-content]')?.textContent).toBe('Author');
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();

    editor.restoreSelection({from: 2, to: 2}, false);
    expect(editor.setBlockquoteCaption('')).toBe(true);
    expect(editor.getMode()).toBe('plain');
    expect(input.querySelector('[data-chat-input-blockquote-mode="rich"] [data-blockquote-caption-content]')).toBeNull();
  });

  test('switches modes immediately when rich-only formatting is added or removed', () => {
    const {editor, input} = mountEditor();
    editor.setTextWithEntities('Quote', [{
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 5,
      pFlags: {}
    }]);
    editor.restoreSelection({from: 2, to: 7}, false);

    expect(editor.applyMarkup({type: 'bold'})).toBe(true);
    expect(editor.getMode()).toBe('plain');
    expect(input.querySelector('[data-chat-input-blockquote-mode="rich"] [data-blockquote-caption-content]')).toBeNull();

    expect(editor.applyMarkup({type: 'subscript'})).toBe(true);
    expect(editor.getMode()).toBe('rich');
    expect(input.querySelector('[data-blockquote-caption-content]')).not.toBeNull();
    expect(editor.getDocument().content?.[0]?.attrs).toMatchObject({
      collapsed: false,
      rich: true
    });

    expect(editor.applyMarkup({type: 'subscript'})).toBe(true);
    expect(editor.getMode()).toBe('plain');
    expect(input.querySelector('[data-chat-input-blockquote-mode="rich"] [data-blockquote-caption-content]')).toBeNull();
  });

  test('emits a structural input event when expansion changes quote serialization', async() => {
    const {editor, input} = mountEditor();
    editor.setTextWithEntities('Quote', [{
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 5,
      pFlags: {}
    }]);
    await Promise.resolve();
    const events: ChatInputEditorInputEvent[] = [];
    input.addEventListener('input', (event) => {
      events.push(event as ChatInputEditorInputEvent);
    });

    editor.setExpanded(true);
    await Promise.resolve();
    expect(events).toHaveLength(1);
    expect(events[0].chatInputEditorStructuralChange).toBe(true);

    editor.setExpanded(false);
    await Promise.resolve();
    expect(events).toHaveLength(2);
    expect(events[1].chatInputEditorStructuralChange).toBe(true);
  });

  test('keeps native rich block and table metadata in the editor schema', () => {
    const {editor} = mountEditor();
    const message: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {rtl: true},
      blocks: [
        {_: 'pageBlockHeading6', text: {_: 'textPlain', text: 'Small heading'}},
        {_: 'pageBlockMath', source: 'x^2 + y^2'},
        {
          _: 'pageBlockTable',
          pFlags: {striped: true},
          title: {_: 'textBold', text: {_: 'textPlain', text: 'Data'}},
          rows: [{
            _: 'pageTableRow',
            cells: [{
              _: 'pageTableCell',
              pFlags: {align_right: true, valign_bottom: true},
              text: {_: 'textPlain', text: '42'}
            }]
          }]
        },
        {
          _: 'pageBlockOrderedList',
          pFlags: {reversed: true},
          start: 3,
          type: 'I',
          items: [{
            _: 'pageListOrderedItemText',
            pFlags: {checkbox: true},
            num: 'III',
            text: {_: 'textPlain', text: 'three'},
            value: 3,
            type: 'I'
          }]
        }
      ],
      photos: [],
      documents: []
    };

    expect(editor.setRichMessage(message)).toBe(true);
    const document = editor.getDocument();
    expect(document.content?.map((node) => node.type)).toEqual([
      'heading',
      'blockMath',
      'chatTableWrapper',
      'orderedList'
    ]);
    expect(document.content?.[0].attrs?.level).toBe(6);
    expect(document.content?.[1].attrs?.source).toBe('x^2 + y^2');
    expect(document.content?.[2].content?.[0]).toMatchObject({
      type: 'chatTableTitle',
      content: [{type: 'text', text: 'Data', marks: [{type: 'bold'}]}]
    });
    expect(document.content?.[2].content?.[1].attrs).toMatchObject({
      bordered: false,
      striped: true
    });
    expect(document.content?.[2].content?.[1].content?.[0].content?.[0].attrs).toMatchObject({
      align: 'right',
      verticalAlign: 'bottom'
    });
    expect(document.content?.[3].attrs).toMatchObject({start: 3, type: 'I', reversed: true});
    expect(document.content?.[3].content?.[0].attrs).toMatchObject({
      checkbox: true,
      checked: false,
      value: 3,
      type: 'I'
    });
    expect(document.content?.[3].content?.[0].attrs?.num).toBeNull();

    const roundTrip = editor.getRichMessage().output;
    expect(editor.isEmpty()).toBe(false);
    expect(roundTrip.pFlags.rtl).toBeUndefined();
    expect(roundTrip.blocks.map((block) => block._)).toEqual(message.blocks.map((block) => block._));
    const table = roundTrip.blocks[2] as PageBlock.pageBlockTable;
    expect(table.title).toEqual((message.blocks[2] as PageBlock.pageBlockTable).title);
    expect(table.rows[0].cells[0].pFlags).toMatchObject({
      align_right: true,
      valign_bottom: true
    });
  });

  test('keeps list number style distinct from the selected item marker', () => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'orderedList',
        attrs: {type: 'I'},
        content: [{
          type: 'listItem',
          attrs: {num: 'a', type: 'a'},
          content: [{type: 'paragraph', content: [{type: 'text', text: 'First'}]}]
        }, {
          type: 'listItem',
          content: [{type: 'paragraph', content: [{type: 'text', text: 'Second'}]}]
        }]
      }]
    })).toBe(true);

    const textPositions: number[] = [];
    tiptap.state.doc.descendants((node, position) => {
      if(node.type.name === 'text') textPositions.push(position);
    });
    editor.restoreSelection({from: textPositions[1], to: textPositions[1]}, false);

    expect(editor.setOrderedListType('A')).toBe(true);
    let list = editor.getDocument().content?.[0];
    expect(list?.attrs?.type).toBe('A');
    expect(list?.content?.map((item) => ({
      num: item.attrs?.num,
      type: item.attrs?.type
    }))).toEqual([
      {num: null, type: null},
      {num: null, type: null}
    ]);

    expect(editor.setOrderedListItemType('i')).toBe(true);
    list = editor.getDocument().content?.[0];
    expect(list?.content?.map((item) => item.attrs?.type)).toEqual([null, 'i']);
    const items = input.querySelectorAll('ol > li');
    expect(items[0].getAttribute('data-list-item-type')).toBeNull();
    expect(items[1].getAttribute('data-list-item-type')).toBe('i');
    expect(items[1].getAttribute('style')).toContain('lower-roman');

    expect(editor.setOrderedListItemType('A')).toBe(true);
    list = editor.getDocument().content?.[0];
    expect(list?.content?.map((item) => item.attrs?.type)).toEqual([null, null]);
  });

  test('hides the main placeholder after restoring a rich draft', () => {
    const {editor, inputField} = mountInputFieldEditor();
    expect(inputField.placeholder.classList.contains('is-empty')).toBe(true);

    expect(editor.setRichMessage({
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockHeading1',
        text: {_: 'textPlain', text: 'Restored draft'}
      }],
      photos: [],
      documents: []
    })).toBe(true);
    inputField.syncFromInput();

    expect(inputField.input.classList.contains('is-empty')).toBe(false);
    expect(inputField.placeholder.classList.contains('is-empty')).toBe(false);
  });

  test('exposes structural toolbar commands with undo and redo history', () => {
    const {editor} = mountEditor();

    editor.setTextWithEntities('item');
    expect(editor.canUndo()).toBe(false);
    expect(editor.toggleBulletList()).toBe(true);
    expect(editor.getDocument().content?.[0].type).toBe('bulletList');
    expect(editor.canUndo()).toBe(true);
    expect(editor.undo()).toBe(true);
    expect(editor.getDocument().content?.[0].type).toBe('paragraph');
    expect(editor.canRedo()).toBe(true);
    expect(editor.redo()).toBe(true);
    expect(editor.getDocument().content?.[0].type).toBe('bulletList');

    expect(editor.toggleOrderedList()).toBe(true);
    expect(editor.getDocument().content?.[0].type).toBe('orderedList');

    editor.setTextWithEntities('const answer = 42;');
    expect(editor.toggleCodeBlock()).toBe(true);
    expect(editor.getDocument().content?.[0].type).toBe('codeBlock');

    editor.setTextWithEntities('x^2');
    selectAllText(editor, 3);
    expect(editor.getSelectedText()).toBe('x^2');
    expect(editor.insertInlineMath('x^2')).toBe(true);
    expect(editor.getDocument().content?.[0].content).toEqual([{
      type: 'inlineMath',
      attrs: {source: 'x^2'}
    }]);
    expect(editor.insertInlineMath('  ')).toBe(false);
  });

  test('keeps a local media preview alive across editor hot reload', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:hot-reload-media');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const preview = createRichMediaPreviewUrl(new Blob(['photo']));
    const {editor} = mountEditor();
    expect(editor.insertRichMedia([{
      type: 'photo',
      photo: {_: 'photo', id: '1', access_hash: '2', file_reference: new Uint8Array([1])} as Photo.photo,
      previewUrl: preview.url
    }])).toBe(true);
    preview.release();
    const before = editor.getDocument();

    const restored = reloadChatInputEditor(editor, createChatInputEditor, {});
    editors.push(restored);
    expect(revoke).not.toHaveBeenCalledWith(preview.url);
    expect(restored.getDocument()).toEqual(before);
    restored.destroy();
    expect(revoke).toHaveBeenCalledWith(preview.url);
  });

  test('restores a snapshot on the same input element for HMR', () => {
    const input = document.createElement('div');
    document.body.append(input);
    const original = createChatInputEditor(input);
    original.setTextWithEntities('hot reload', [{_: 'messageEntitySpoiler', offset: 4, length: 6}]);
    original.restoreSelection({from: 5, to: 11}, false);
    original.setEditable(false);
    const snapshot = original.snapshot();
    expect(input.classList.contains('tiptap')).toBe(true);
    original.destroy();
    expect(input.classList.contains('tiptap')).toBe(false);

    const restored = createChatInputEditor(input, {}, snapshot);
    editors.push(restored);

    expect(restored.input).toBe(input);
    expect(input.className.match(/\btiptap\b/g)).toHaveLength(1);
    expect(getChatInputEditor(input)).toBe(restored);
    expect(restored.getRichValue(true, false)).toEqual({
      value: 'hot reload',
      entities: [{_: 'messageEntitySpoiler', offset: 4, length: 6}],
      caretPos: -1
    });
    expect(restored.captureSelection()).toEqual(snapshot.selection);
    expect(restored.snapshot().editable).toBe(false);
  });

  test('updates editability without replacing the mounted input', () => {
    const {editor, input} = mountEditor();

    editor.setEditable(false);
    expect(editor.input).toBe(input);
    expect(editor.snapshot().editable).toBe(false);
    expect(input.getAttribute('contenteditable')).toBe('false');

    editor.setEditable(true);
    expect(editor.snapshot().editable).toBe(true);
    expect(input.getAttribute('contenteditable')).toBe('true');
  });

  test('routes getRichValueWithCaret and applyMarkdown through the registered editor', async() => {
    const {applyMarkdown} = await import('@helpers/dom/markdown');
    const {editor, input} = mountEditor();
    editor.setTextWithEntities('route');
    selectAllText(editor, 5);
    const getRichValue = vi.spyOn(editor, 'getRichValue');
    const applyMarkup = vi.spyOn(editor, 'applyMarkup');

    expect(getRichValueWithCaret(input, true, false)).toEqual({
      value: 'route',
      entities: [],
      caretPos: -1
    });
    expect(getRichValue).toHaveBeenCalledWith(true, false);

    expect(applyMarkdown({input, type: 'bold'})).toBe(true);
    expect(applyMarkup).toHaveBeenCalledWith({type: 'bold', href: undefined, dateSuffix: undefined});
    expect(findEntity(editor.getRichValue().entities, 'messageEntityBold')).toMatchObject({offset: 0, length: 5});
  });

  test('the caret at the end of a draft that ends in a table: in its last cell, or after it for what is added (dictation)', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(editor.setDocument(tableDocument([['A', 'B']], false))).toBe(true);
    expect(tiptap.state.doc.lastChild!.type.name).toBe('paragraph');

    editor.focusAtEnd(false);
    expect(tiptap.state.selection.$from.parent.textContent).toBe('B');

    editor.focusAtEnd(false, true);
    const {$from} = tiptap.state.selection;
    expect($from.depth).toBe(1);
    expect($from.parent).toBe(tiptap.state.doc.lastChild);
  });

  test('dictation keeps the caret the composer put after a trailing table: the words never go into its last cell', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(editor.setDocument(tableDocument([['A', 'B']], false))).toBe(true);
    editor.focusAtEnd(false, true);
    const writer = new DictationWriter(editor);
    expect(writer.update(editor, 'hello', '')).toBe(true);
    expect(tiptap.state.doc.firstChild!.textContent).toBe('AB');
    expect(tiptap.state.doc.child(1).textContent.trim()).toBe('hello');

    const {editor: other} = mountEditor();
    const otherTiptap = (other as TiptapEditorInternals).editor;
    expect(other.setDocument(tableDocument([['A', 'B']], false))).toBe(true);
    const otherWriter = new DictationWriter(other);
    expect(otherWriter.update(other, 'there', '')).toBe(true);
    expect(otherTiptap.state.doc.firstChild!.textContent).toBe('AB');
    expect(otherTiptap.state.doc.child(1).textContent.trim()).toBe('there');
  });
});

describe('composition-safe editor reload', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function mountScheduler() {
    const input = document.createElement('div');
    let composing = false;
    const scheduler = createChatInputEditorReloadScheduler(input, () => composing);
    const start = () => composing = true;
    const end = () => {
      composing = false;
      input.dispatchEvent(new CompositionEvent('compositionend'));
    };
    return {end, scheduler, start};
  }

  test('runs immediately outside composition and coalesces pending reloads', () => {
    const {end, scheduler, start} = mountScheduler();
    const first = vi.fn();
    const stale = vi.fn();
    const latest = vi.fn();
    scheduler.run(first);
    expect(first).toHaveBeenCalledOnce();
    start();
    scheduler.run(stale);
    end();
    scheduler.run(latest);
    expect(latest).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(stale).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    scheduler.destroy();
  });

  test('defers a reload requested only after compositionend', () => {
    const {end, scheduler, start} = mountScheduler();
    const reload = vi.fn();
    start();
    end();
    scheduler.run(reload);
    expect(reload).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(reload).toHaveBeenCalledOnce();
    scheduler.destroy();
  });

  test('waits for a new composition that starts during the settling delay', () => {
    const {end, scheduler, start} = mountScheduler();
    const reload = vi.fn();
    start();
    scheduler.run(reload);
    end();
    start();
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
    end();
    vi.runAllTimers();
    expect(reload).toHaveBeenCalledOnce();
    scheduler.destroy();
  });

  test('drops pending reloads and future events after disposal', () => {
    const {end, scheduler, start} = mountScheduler();
    const reload = vi.fn();
    start();
    scheduler.run(reload);
    end();
    scheduler.destroy();
    vi.runAllTimers();
    end();
    scheduler.run(reload);
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('plain message schema', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const names = (type: string) => PLAIN_MESSAGE_EXTENSIONS
  .filter((extension) => extension.type === type)
  .map((extension) => extension.name);

  test('carries every node and mark a plain message can represent', () => {
    expect(new Set(names('node'))).toEqual(new Set(['doc', ...PLAIN_MESSAGE_NODE_NAMES]));
    const marks = new Set(PLAIN_MESSAGE_MARK_NAMES);
    // inlineQuote belongs to the mode check only. No extension installs it as a schema mark.
    marks.delete('inlineQuote');
    expect(new Set(names('mark'))).toEqual(marks);
  });

  test('leaves out everything a caption cannot carry', () => {
    const all = [...TIPTAP_BASE_EXTENSIONS, ...CHAT_INPUT_EXTENSIONS];
    const dropped = all
    .filter((extension) => !PLAIN_MESSAGE_EXTENSIONS.includes(extension))
    .map((extension) => extension.name);

    expect(dropped).toEqual(expect.arrayContaining([
      'heading', 'pullquote', 'details', 'chatTableWrapper', 'tableCell', 'tableHeader',
      'richMedia', 'richMap', 'richFooter', 'richDivider', 'richAnchor', 'inlineRichAnchor',
      'blockMath', 'inlineMath', 'opaqueRichBlock', 'taskList', 'taskItem',
      'highlight', 'subscript', 'superscript',
      'chatBlockReorder', 'chatRichBlockEditing', 'chatRichMediaUploadHistory', 'tableKit'
    ]));
    expect(dropped).not.toEqual(expect.arrayContaining([...PLAIN_MESSAGE_NODE_NAMES]));
  });

  test('a plain field stays in plain mode and serializes to text and entities', () => {
    const {editor} = mountEditor(undefined, {plainOnly: true});
    editor.setTextWithEntities('Caption', [{_: 'messageEntityBold', offset: 0, length: 7}]);
    expect(editor.getMode()).toBe('plain');

    const value = editor.getRichValue(true);
    expect(value.value).toBe('Caption');
    expect(value.entities).toEqual([{_: 'messageEntityBold', offset: 0, length: 7}]);
    expect(editor.getLegacyValueIfLossless()).toBeTruthy();
  });

  test('refuses a rich block instead of accepting one it cannot send', () => {
    const {editor} = mountEditor(undefined, {plainOnly: true});
    expect(editor.setDocument({
      type: 'doc',
      content: [{type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Title'}]}]
    })).toBe(false);
    expect(editor.isEmpty()).toBe(true);
    expect(editor.getMode()).toBe('plain');
  });
});

describe('chat input editor direction', () => {
  const {mountEditor} = useChatInputEditorHarness();

  test('a draft is laid out in the direction it is sent in, an empty one in the field\'s', () => {
    const {editor, input} = mountEditor();
    input.setAttribute('dir', 'auto');

    editor.setTextWithEntities('Hello, world.');
    expect(input.dir).toBe('ltr');

    editor.setTextWithEntities('مرحبا بالعالم');
    expect(input.dir).toBe('rtl');

    editor.setTextWithEntities('123');
    expect(input.dir).toBe('ltr');

    editor.setTextWithEntities('😀 مرحبا');
    expect(input.dir).toBe('rtl');

    editor.setTextWithEntities('');
    expect(input.getAttribute('dir')).toBe('auto');
  });

  test('emoji, icons and variation selectors decide no direction', () => {
    expect(isRTL('😀 مرحبا')).toBe(true);
    expect(isRTL('❤️ שלום')).toBe(true);
    expect(isRTL('😀 hello')).toBe(false);
    expect(isRTL('hello مرحبا')).toBe(false);
    expect(isRTL('漢字 مرحبا')).toBe(false);
  });

  test('the draft\'s direction is the one its rich message is sent with', () => {
    const {editor, input} = mountEditor();

    for(const document of [
      {type: 'doc', content: [{type: 'paragraph'}, {type: 'paragraph', content: [{type: 'text', text: 'שלום, world'}]}]},
      {type: 'doc', content: [{type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Title'}]}, {type: 'paragraph', content: [{type: 'text', text: 'نص'}]}]},
      {type: 'doc', content: [{type: 'blockquote', content: [{type: 'paragraph', content: [{type: 'text', text: 'مرحبا'}]}]}, {type: 'paragraph', content: [{type: 'text', text: 'Hi'}]}]},
      {type: 'doc', content: [{type: 'blockquote', attrs: {collapsed: true}, content: [
        {type: 'paragraph', content: [{type: 'text', text: '123'}]},
        {type: 'paragraph', content: [{type: 'text', text: 'مرحبا'}]}
      ]}]},
      {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: '❤️ שלום'}]}]},
      {type: 'doc', content: [{type: 'paragraph', content: [
        {type: 'richButton', attrs: {action: 'copy', copyText: 'x', label: [{type: 'text', text: 'Hello'}]}},
        {type: 'text', text: ' مرحبا'}
      ]}]}
    ]) {
      expect(editor.setDocument(document)).toBe(true);
      const {output} = editor.getRichMessage();
      expect(input.dir).toBe(output.pFlags.rtl ? 'rtl' : 'ltr');
    }
  });
});

describe('chat input editor toolbar button and selection visibility', () => {
  const viewport = {top: 56, bottom: 244};

  test('cancels mousedown before the button handler without swallowing it', () => {
    const button = document.createElement('button');
    preserveEditorSelectionOnToolbarButton(button);
    const handler = vi.fn((event: MouseEvent) => {
      expect(event.defaultPrevented).toBe(true);
    });
    button.addEventListener('mousedown', handler);

    const event = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true
    });
    expect(button.dispatchEvent(event)).toBe(false);
    expect(handler).toHaveBeenCalledOnce();
  });

  test('marks the button and its contents as selection-preserving targets', () => {
    const button = document.createElement('button');
    const icon = document.createElement('span');
    button.append(icon);
    preserveEditorSelectionOnToolbarButton(button);

    expect(isEditorSelectionPreservingTarget(button)).toBe(true);
    expect(isEditorSelectionPreservingTarget(icon)).toBe(true);
    expect(isEditorSelectionPreservingTarget(document.body)).toBe(false);
  });

  test('computes vertical visibility adjustments for carets and tall blocks', () => {
    expect(getVerticalVisibilityAdjustment({top: 40, bottom: 58}, viewport)).toBe(-16);
    expect(getVerticalVisibilityAdjustment({top: 240, bottom: 260}, viewport)).toBe(16);
    expect(getVerticalVisibilityAdjustment({top: 100, bottom: 118}, viewport)).toBe(0);
    expect(getVerticalVisibilityAdjustment({top: 30, bottom: 300}, viewport)).toBe(-26);
    expect(getVerticalVisibilityAdjustment({top: 100, bottom: 310}, viewport)).toBe(44);
  });
});

describe('Tiptap chat input editor: replacing a range with lines that join the text around it', () => {
  const {mountEditor} = useChatInputEditorHarness();

  function mountAt(value: string, position: number) {
    const {editor} = mountEditor();
    editor.setTextWithEntities(value);
    (editor as TiptapEditorInternals).editor.commands.setTextSelection(position);
    return editor;
  }

  test('splits the line at the caret: the first line continues it, the last one runs into the rest', () => {
    const editor = mountAt('AC', 2);
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, ' x\nB', [], {joinLines: true})).toBe(true);
    const {value, caretPos} = editor.getRichValue(false, true);
    expect(value).toBe('A x\nBC');
    expect(caretPos).toBe('A x\nB'.length);
    editor.undo();
    expect(editor.getRichValue(false, false).value).toBe('AC');
  });

  test('a lone line break is a new line at the caret, an empty one between is an empty line', () => {
    const atEnd = mountAt('A', 2);
    let {from, to} = atEnd.captureSelection();
    atEnd.replaceDocumentRange(from, to, '\n', [], {joinLines: true});
    expect(atEnd.getRichValue(false, false).value).toBe('A\n');

    const paragraph = mountAt('A', 2);
    ({from, to} = paragraph.captureSelection());
    paragraph.replaceDocumentRange(from, to, '\n\nB', [], {joinLines: true});
    expect(paragraph.getRichValue(false, false).value).toBe('A\n\nB');
  });

  test('without it, lines still stand as paragraphs of their own', () => {
    const editor = mountAt('A', 2);
    const {from, to} = editor.captureSelection();
    editor.replaceDocumentRange(from, to, ' x\nB');
    expect(editor.getRichValue(false, false).value).toBe('A\n x\nB');
  });

  test('in a block of code a line break stays a line of that block, and so does the text after it', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('oneEND', [{_: 'messageEntityPre', offset: 0, length: 6, language: ''}]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setTextSelection(4);
    expect(tiptap.state.selection.$from.parent.type.name).toBe('codeBlock');
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, '\nTwo', [], {joinLines: true})).toBe(true);
    const blocks = editor.getDocument().content;
    expect(blocks).toHaveLength(1);
    expect(blocks![0].type).toBe('codeBlock');
    expect(tiptap.state.doc.firstChild!.textContent).toBe('one\nTwoEND');
    expect(editor.captureSelection().from).toBe(from + '\nTwo'.length);
    editor.undo();
    expect(tiptap.state.doc.firstChild!.textContent).toBe('oneEND');
  });

  test('in a field of inline content only a line break stays in the field, as a hard break', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setContent({type: 'doc', content: [{
      type: 'blockquote',
      attrs: {collapsed: false},
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Body'}]},
        {type: 'blockquoteCaption', content: [{type: 'text', text: 'AB'}]}
      ]
    }]});
    const quote = () => tiptap.state.doc.firstChild!;
    const caption = quote().lastChild!;
    expect(caption.type.name).toBe('blockquoteCaption');
    const at = 1 + quote().firstChild!.nodeSize + 1 + 1;
    tiptap.commands.setTextSelection(at);
    expect(tiptap.state.selection.$from.parent.type.name).toBe('blockquoteCaption');
    const blocksBefore = tiptap.state.doc.childCount;
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, ' one\nTwo ', [], {joinLines: true})).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(blocksBefore);
    expect(quote().childCount).toBe(2);
    expect(quote().firstChild!.textContent).toBe('Body');
    expect(quote().lastChild!.type.name).toBe('blockquoteCaption');
    expect(quote().lastChild!.textBetween(0, quote().lastChild!.content.size, '', '|')).toBe('A one|Two B');
  });
});
