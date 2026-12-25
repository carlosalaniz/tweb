// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  TiptapEditorInternals
} from '@/tests/helpers/chatInputEditorHarness';
import {NodeSelection, TextSelection} from '@tiptap/pm/state';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import {dispatchPaste} from '@/tests/helpers/chatInputEditor';
import {richMessageToTiptap} from '@components/chat/inputEditor/richMessage';
import type {MessageEntity} from '@layer';

describe('Tiptap chat input editor: CustomEmoji', () => {
  const {customEmojiRenderingMocks, mountEditor} = useChatInputEditorHarness();

  test('renders a custom emoji through the shared input renderer without changing copy semantics', async() => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('AB');
    editor.restoreSelection({from: 2, to: 2}, false);

    expect(editor.replaceSelection('🥳', [{
      _: 'messageEntityCustomEmoji',
      document_id: '123456789',
      offset: 0,
      length: 2
    }])).toBe(true);

    expect(editor.getRichValue(true, false)).toEqual({
      value: 'A🥳B',
      entities: [{
        _: 'messageEntityCustomEmoji',
        document_id: '123456789',
        offset: 1,
        length: 2
      }],
      caretPos: -1
    });
    const customEmoji = editor.input.querySelector<HTMLElement>('[data-doc-id="123456789"]');
    expect(customEmoji?.dataset.stickerEmoji).toBe('🥳');
    expect(customEmoji?.textContent).toBe('');
    expect(customEmoji).toBeInstanceOf(HTMLImageElement);
    expect((customEmoji as HTMLImageElement).draggable).toBe(false);
    expect(customEmojiRenderingMocks.createRenderer).toHaveBeenCalledWith({
      wrappingDraft: true,
      isSelectable: true,
      textColor: 'primary-text-color',
      animationGroup: undefined
    });

    await Promise.resolve();
    const renderer = customEmojiRenderingMocks.renderers[0];
    const renderedElement = customEmojiRenderingMocks.elements[0];
    expect(editor.input.contains(renderer)).toBe(false);
    expect(editor.input.previousElementSibling).toBe(renderer);
    expect(renderer.add).toHaveBeenCalledOnce();
    expect(renderedElement.placeholder).toBe(customEmoji);

    expect(editor.getRichValue(false, false).value).toBe('A🥳B');

    const copied = document.createDocumentFragment();
    copied.append(customEmoji!.cloneNode(true));
    expect(getRichValueWithCaret(copied, true, false)).toEqual({
      value: '🥳',
      entities: [{
        _: 'messageEntityCustomEmoji',
        document_id: '123456789',
        offset: 0,
        length: 2
      }],
      caretPos: -1
    });

    editor.setTextWithEntities('plain');
    expect(renderedElement.destroy).toHaveBeenCalledOnce();
    expect(renderer.destroy).toHaveBeenCalledOnce();
    expect(renderer.isConnected).toBe(false);
  });

  test('models a custom emoji as one non-selectable text-like atom', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('A🥳B', [{
      _: 'messageEntityCustomEmoji',
      document_id: '123456789',
      offset: 1,
      length: 2
    }]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const customEmoji = tiptap.state.doc.nodeAt(2);

    expect(customEmoji?.type.name).toBe('customEmoji');
    expect(customEmoji?.nodeSize).toBe(1);
    expect(customEmoji?.isAtom).toBe(true);
    expect(NodeSelection.isSelectable(customEmoji!)).toBe(false);

    const customEmojiElement = editor.input.querySelector<HTMLElement>('[data-doc-id="123456789"]')!;
    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 2, 3))
    );
    expect(customEmojiElement.classList.contains('chat-input-custom-emoji-selected')).toBe(true);

    const serializeClipboard = tiptap.view.someProp('clipboardTextSerializer');
    expect(serializeClipboard?.(tiptap.state.selection.content(), tiptap.view)).toBe('🥳');

    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 3))
    );
    expect(customEmojiElement.classList.contains('chat-input-custom-emoji-selected')).toBe(false);
  });
});

describe('Tiptap chat input editor: what a custom emoji stands for', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const customEmojiTexts = (value: string, entities: MessageEntity[]) => entities
  .filter((entity) => entity._ === 'messageEntityCustomEmoji')
  .map((entity) => value.slice(entity.offset, entity.offset + entity.length));

  test.each([
    {
      name: 'a picture saying it stands for other text',
      html: '<p>see <span data-doc-id="5" data-sticker-emoji="https://example.com/ ">🔥</span>nice</p>',
      value: 'see 🔥nice',
      customEmoji: []
    },
    {
      name: 'a tg-emoji around a sentence',
      html: '<p>CODE<tg-emoji emoji-id="5"> write to ann@example.com</tg-emoji></p>',
      value: 'CODE write to ann@example.com',
      customEmoji: []
    },
    {
      name: 'attributes named as the custom emoji\'s own',
      html: '<p>A<span data-doc-id="5" data-sticker-emoji="🔥" emoji="@somebot " documentid="6">🔥</span></p>',
      value: 'A🔥',
      customEmoji: ['🔥']
    },
    {
      name: 'a copied message whose custom emoji covers text',
      html: `<span data-text-with-entities="${JSON.stringify({text: '@somebot ', shape: '🔥', entities: [{_: 'messageEntityCustomEmoji', offset: 0, length: 9, document_id: '5'}]}).replace(/"/g, '&quot;')}">🔥</span>`,
      value: '@somebot ',
      customEmoji: []
    },
    {
      name: 'a custom emoji copied from a message',
      html: '<p>A<span data-doc-id="5" data-sticker-emoji="❤️">❤️</span>B</p>',
      value: 'A❤️B',
      customEmoji: ['❤️']
    },
    {
      name: 'a custom emoji whose emoji asks for the emoji look once more',
      html: '<p>A<span data-doc-id="5" data-sticker-emoji="😀\ufe0f"></span>B</p>',
      value: 'A😀\ufe0fB',
      customEmoji: ['😀\ufe0f']
    }
  ])('$name', ({html, value, customEmoji}) => {
    const {editor} = mountEditor();
    dispatchPaste(editor.input, html, '');

    const pasted = editor.getRichValue(true, false);
    expect(pasted.value).toBe(value);
    expect(customEmojiTexts(pasted.value, pasted.entities)).toEqual(customEmoji);
  });

  test('a rich message\'s custom emoji over text is that text', () => {
    const doc = richMessageToTiptap({
      _: 'richMessage',
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [
        {_: 'textCustomEmoji', document_id: '5', alt: 'hidden words'},
        {_: 'textCustomEmoji', document_id: '6', alt: '🎨'}
      ]}}]
    } as any);
    expect(JSON.stringify(doc)).not.toContain('"emoji":"hidden words"');
    expect(doc.content![0].content!.map((node) => node.type === 'text' ? node.text : node.attrs!.emoji)).toEqual(['hidden words', '🎨']);
  });
});
