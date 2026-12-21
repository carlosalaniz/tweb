// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  TiptapEditorInternals,
  tableDocument,
  typeTextThroughEditorView
} from '@/tests/helpers/chatInputEditorHarness';
import {AllSelection, Selection, TextSelection} from '@tiptap/pm/state';
import createChatInputEditor from '@components/chat/inputEditor';
import isInputEmpty, {isInputPlaceholderEmpty} from '@helpers/dom/isInputEmpty';
import {isNewLineShortcutPressed} from '@helpers/dom/isSendShortcutPressed';
import {setAppSettingsSilent} from '@stores/appSettings';

describe('Tiptap chat input editor: Keyboard', () => {
  const {editors, mountEditor, mountInputFieldEditor, expectSingleTerminalParagraph, logicalContent, logicalTopLevelText} = useChatInputEditorHarness();

  test('keeps exactly one empty terminal paragraph after every document mutation', () => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;

    expectSingleTerminalParagraph(input, tiptap);

    editor.setTextWithEntities('Body');
    expect(tiptap.state.doc.childCount).toBe(2);
    expect(tiptap.state.doc.firstChild?.textContent).toBe('Body');
    expectSingleTerminalParagraph(input, tiptap);

    expect(editor.setDocument({
      type: 'doc',
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Body'}]},
        {type: 'paragraph'},
        {type: 'paragraph'}
      ]
    })).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(4);
    expect(logicalContent(tiptap)).toHaveLength(3);
    expectSingleTerminalParagraph(input, tiptap);

    expect(tiptap.commands.setContent(tableDocument([['A', 'B'], ['C', 'D']]))).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(2);
    expect(tiptap.state.doc.firstChild?.type.name).toBe('chatTableWrapper');
    expectSingleTerminalParagraph(input, tiptap);

    tiptap.view.dispatch(tiptap.state.tr.delete(0, tiptap.state.doc.content.size));
    expect(tiptap.state.doc.childCount).toBe(1);
    expectSingleTerminalParagraph(input, tiptap);
  });

  test('creates a new terminal paragraph as soon as the current sentinel receives text', () => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('Body');

    const sentinel = expectSingleTerminalParagraph(input, tiptap);
    editor.restoreSelection({
      from: sentinel.position + 1,
      to: sentinel.position + 1
    }, false);
    typeTextThroughEditorView(tiptap, 'X');

    expect(tiptap.state.doc.childCount).toBe(3);
    expect(tiptap.state.doc.child(1).textContent).toBe('X');
    expect(tiptap.state.selection.$from.index(0)).toBe(1);
    expectSingleTerminalParagraph(input, tiptap);

    expect(editor.undo()).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(2);
    expect(logicalTopLevelText(tiptap)).toEqual(['Body']);
    expectSingleTerminalParagraph(input, tiptap);

    expect(editor.redo()).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(3);
    expect(logicalTopLevelText(tiptap)).toEqual(['Body', 'X']);
    expectSingleTerminalParagraph(input, tiptap);

    typeTextThroughEditorView(tiptap, 'Y');
    expect(tiptap.state.doc.childCount).toBe(3);
    expect(tiptap.state.doc.child(1).textContent).toBe('XY');
    expectSingleTerminalParagraph(input, tiptap);
  });

  test.each([
    ['the new-line shortcut', {shiftKey: true}],
    ['Enter itself', {}],
    ['Ctrl+Enter', {ctrlKey: true}]
  ] as const)('breaks no line in an empty composer with %s', (_name, init) => {
    const {editor, input} = mountEditor(undefined, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey
    });
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.focusAtEnd(false);

    const event = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...init});
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(1);
    expect(editor.getRichValue(false).value).toBe('');

    editor.setTextWithEntities('line');
    editor.focusAtEnd(false);
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, shiftKey: true}));
    expect(editor.getRichValue(false).value).toBe('line\n');
  });

  test.each([false, true])(
    'inserts one newline from the terminal placeholder with shiftKey=%s',
    (shiftKey) => {
      const {editor, input} = mountEditor(undefined, {
        isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey === shiftKey
      });
      const tiptap = (editor as TiptapEditorInternals).editor;
      editor.setDocument({
        type: 'doc',
        content: [{
          type: 'heading',
          attrs: {level: 1},
          content: [{type: 'text', text: 'Heading'}]
        }]
      });
      const sentinel = expectSingleTerminalParagraph(input, tiptap);
      editor.restoreSelection({
        from: sentinel.position + 1,
        to: sentinel.position + 1
      }, false);

      for(let count = 1; count <= 3; ++count) {
        input.dispatchEvent(new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Enter',
          shiftKey
        }));

        expect(editor.getRichValue(false, false).value).toBe(`Heading${'\n'.repeat(count)}`);
        expect(tiptap.state.doc.childCount).toBe(2 + count);
        expect(tiptap.state.selection.$from.parent).toBe(tiptap.state.doc.lastChild);
        expectSingleTerminalParagraph(input, tiptap);
      }

      for(let count = 2; count >= 0; --count) {
        expect(editor.undo()).toBe(true);
        expect(editor.getRichValue(false, false).value).toBe(`Heading${'\n'.repeat(count)}`);
        expectSingleTerminalParagraph(input, tiptap);
      }
      for(let count = 1; count <= 3; ++count) {
        expect(editor.redo()).toBe(true);
        expect(editor.getRichValue(false, false).value).toBe(`Heading${'\n'.repeat(count)}`);
        expectSingleTerminalParagraph(input, tiptap);
      }

      input.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Backspace'
      }));
      expect(editor.getRichValue(false, false).value).toBe('Heading\n\n');
      expectSingleTerminalParagraph(input, tiptap);
    }
  );

  test('excludes the terminal paragraph from text, rich-message, and clipboard serialization', () => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('Body');
    expectSingleTerminalParagraph(input, tiptap);

    expect(editor.getRichValue(true, false)).toEqual({
      value: 'Body',
      entities: [],
      caretPos: -1
    });
    const rich = editor.getRichMessage();
    [rich.input, rich.output].forEach((message) => {
      expect(message.blocks).toHaveLength(1);
      expect(message.blocks[0]).toMatchObject({
        _: 'pageBlockParagraph',
        text: {_: 'textPlain', text: 'Body'}
      });
    });

    tiptap.view.dispatch(tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc)));
    let copied = tiptap.state.selection.content();
    tiptap.view.someProp('transformCopied', (transform) => {
      copied = transform(copied, tiptap.view);
    });
    expect(copied.content.childCount).toBe(1);
    expect(copied.content.firstChild?.textContent).toBe('Body');
    const serializeClipboard = tiptap.view.someProp('clipboardTextSerializer');
    expect(serializeClipboard?.(copied, tiptap.view)).toBe('Body');
  });

  test('blocks horizontal spaces on an empty first line', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const handleTextInput = tiptap.view.someProp('handleTextInput');

    [' ', '\u00a0', '\u3000', '\t'].forEach((space) => {
      expect(handleTextInput?.(
        tiptap.view,
        1,
        1,
        space,
        () => tiptap.state.tr.insertText(space)
      )).toBe(true);
    });
    expect(editor.replaceSelection(' \u00a0')).toBe(false);
    expect(editor.getRichValue(false, false).value).toBe('');

    const handleDOMEvents = tiptap.view.someProp('handleDOMEvents');
    const event = new InputEvent('beforeinput', {
      cancelable: true,
      data: ' ',
      inputType: 'insertText'
    });
    expect(handleDOMEvents!.beforeinput!(tiptap.view, event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  test('allows spaces after content and on an empty later line', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const handleTextInput = tiptap.view.someProp('handleTextInput');

    expect(handleTextInput?.(
      tiptap.view,
      1,
      1,
      ' text',
      () => tiptap.state.tr.insertText(' text')
    )).toBe(false);
    expect(editor.replaceSelection('text')).toBe(true);
    expect(editor.replaceSelection(' ')).toBe(true);

    editor.setTextWithEntities('\n');
    tiptap.view.dispatch(tiptap.state.tr.setSelection(Selection.atEnd(tiptap.state.doc)));
    const {from, to} = tiptap.state.selection;
    expect(handleTextInput?.(
      tiptap.view,
      from,
      to,
      ' ',
      () => tiptap.state.tr.insertText(' ')
    )).toBe(false);
  });

  test('blocks spaces when the empty first line has later content', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('\nsecond');
    const tiptap = (editor as TiptapEditorInternals).editor;
    const handleTextInput = tiptap.view.someProp('handleTextInput');

    expect(handleTextInput?.(
      tiptap.view,
      1,
      1,
      ' ',
      () => tiptap.state.tr.insertText(' ')
    )).toBe(true);
  });

  test.each([
    ['- ', 'bulletList'],
    ['1. ', 'orderedList']
  ] as const)('starts a %s list through the typing input rule', async(marker, listType) => {
    const {editor, inputField} = mountInputFieldEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.focusAtEnd(false);

    expect(tiptap.commands.insertContent(marker, {applyInputRules: true})).toBe(true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(tiptap.getJSON().content?.[0].type).toBe(listType);
    expect(editor.isEmpty()).toBe(true);
    expect(isInputEmpty(editor.input)).toBe(true);
    expect(editor.isPlaceholderEmpty()).toBe(false);
    expect(isInputPlaceholderEmpty(editor.input)).toBe(false);
    expect(inputField.isEmpty()).toBe(true);
    expect(inputField.input.classList.contains('is-empty')).toBe(false);
    expect(inputField.placeholder.classList.contains('is-empty')).toBe(false);
  });

  test.each([
    ['- ', 'pageBlockList'],
    ['1. ', 'pageBlockOrderedList']
  ] as const)('a list typed with %j into the collapsed field is sent as a rich message', async(marker, block) => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(input.closest('.is-message-input-expanded')).toBeNull();
    editor.focusAtEnd(false);

    expect(tiptap.commands.insertContent(marker, {applyInputRules: true})).toBe(true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(tiptap.commands.insertContent('one')).toBe(true);

    expect(editor.getMode()).toBe('rich');
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();
    expect(editor.getRichMessage().input.blocks[0]._).toBe(block);
  });

  test('uses Shift+Enter for list items when Enter is the send shortcut', () => {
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
    editor.setDocument({type: 'doc', content: [{type: 'bulletList', content: [{
      type: 'listItem',
      content: [{type: 'paragraph', content: [{type: 'text', text: 'first'}]}]
    }]}]});
    editor.focusAtEnd();

    const pressEnter = (shiftKey = false) => input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey
    }));
    pressEnter();

    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(send).toHaveBeenCalledOnce();
    expect(tiptap.getJSON().content?.[0].content).toHaveLength(1);

    pressEnter(true);
    expect(send).toHaveBeenCalledOnce();
    expect(tiptap.getJSON().content?.[0].content).toHaveLength(2);
    expect(editor.getRichValue(false, false).value).toBe('- first\n- ');

    pressEnter(true);
    expect(send).toHaveBeenCalledOnce();
    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['bulletList', 'paragraph']);
    expect(editor.getRichValue(false, false).value).toBe('- first\n');

    pressEnter();
    expect(send).toHaveBeenCalledTimes(2);
  });

  test('keeps every configured newline in the paragraph, so an empty line stays in the text', () => {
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
    editor.setTextWithEntities('first');
    editor.focusAtEnd();

    const newLine = () => input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey: true
    }));
    newLine();

    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(send).not.toHaveBeenCalled();
    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['paragraph']);
    expect(tiptap.getJSON().content?.[0].content).toMatchObject([
      {type: 'text', text: 'first'},
      {type: 'hardBreak'}
    ]);
    expect(editor.getRichValue(false, false).value).toBe('first\n');

    newLine();
    typeTextThroughEditorView(tiptap, 'second');

    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['paragraph']);
    expect(tiptap.getJSON().content?.[0].content).toEqual([
      {type: 'text', text: 'first'},
      {type: 'hardBreak'},
      {type: 'hardBreak'},
      {type: 'text', text: 'second'}
    ]);
    expect(editor.getRichValue(false, false).value).toBe('first\n\nsecond');
  });

  test('removes one newline per Backspace, a break or an empty line between paragraphs alike', () => {
    const input = document.createElement('div');
    input.className = 'input-message-input';
    document.body.append(input);
    const editor = createChatInputEditor(input, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey,
      onKeyDown: () => false
    });
    editors.push(editor);
    editor.setTextWithEntities('first');
    editor.focusAtEnd();

    const press = (key: 'Backspace' | 'Enter') => input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key,
      shiftKey: key === 'Enter'
    }));
    press('Enter');
    press('Enter');

    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(editor.getRichValue(false, false).value).toBe('first\n\n');
    press('Backspace');
    expect(editor.getRichValue(false, false).value).toBe('first\n');
    press('Backspace');
    expect(editor.getRichValue(false, false).value).toBe('first');

    editor.setTextWithEntities('first\n\nsecond');
    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    tiptap.commands.setTextSelection(tiptap.state.doc.child(0).nodeSize + 1);
    press('Backspace');
    expect(editor.getRichValue(false, false).value).toBe('first\nsecond');
  });

  test('makes a block of a marker typed at the start of a later line', () => {
    const {editor, input} = mountEditor(undefined, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey,
      onKeyDown: () => false
    });
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('first');
    editor.focusAtEnd();
    input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey: true
    }));

    typeTextThroughEditorView(tiptap, '- item');

    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['paragraph', 'bulletList']);
    expect(logicalTopLevelText(tiptap)).toEqual(['first', 'item']);
  });

  test('leaves a marker typed in inline code on its line', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setDocument({type: 'doc', content: [{type: 'paragraph', content: [
      {type: 'text', text: 'first'},
      {type: 'hardBreak'},
      {type: 'text', text: '-', marks: [{type: 'code'}]}
    ]}]});
    editor.focusAtEnd();

    typeTextThroughEditorView(tiptap, ' ');

    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['paragraph']);
    expect(editor.getRichValue(false, false).value).toBe('first\n- ');
  });

  test('uses plain Enter for list items when Ctrl+Enter is the send shortcut', () => {
    const input = document.createElement('div');
    input.className = 'input-message-input';
    document.body.append(input);
    const send = vi.fn();
    const editor = createChatInputEditor(input, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && !event.ctrlKey,
      onKeyDown: (event) => {
        if(event.key !== 'Enter' || !event.ctrlKey) return false;
        send();
        return true;
      }
    });
    editors.push(editor);
    editor.setTextWithEntities('- first');
    editor.focusAtEnd();

    input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter'
    }));

    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(send).not.toHaveBeenCalled();
    expect(tiptap.getJSON().content?.[0].content).toHaveLength(2);

    input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'Enter'
    }));
    expect(send).toHaveBeenCalledOnce();
    expect(tiptap.getJSON().content?.[0].content).toHaveLength(2);
  });

  test('derives the new-line key from the current send shortcut', () => {
    const enter = (options: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {
      key: 'Enter',
      ...options
    });

    setAppSettingsSilent('sendShortcut', 'enter');
    expect(isNewLineShortcutPressed(enter())).toBe(false);
    expect(isNewLineShortcutPressed(enter({shiftKey: true}))).toBe(true);

    setAppSettingsSilent('sendShortcut', 'ctrlEnter');
    expect(isNewLineShortcutPressed(enter())).toBe(true);
    expect(isNewLineShortcutPressed(enter({shiftKey: true}))).toBe(false);
  });

  test.each(['Backspace', 'Delete'])('collapses the selection after %s clears all content', (key) => {
    const {editor, input} = mountEditor();
    editor.setTextWithEntities('sample');
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.commands.selectAll()).toBe(true);
    expect(tiptap.state.selection).toBeInstanceOf(AllSelection);

    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key
    });
    expect(input.dispatchEvent(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);

    expect(editor.getRichValue(true, true)).toEqual({value: '', entities: [], caretPos: 0});
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
    expect(tiptap.state.selection.empty).toBe(true);
    expect(tiptap.state.selection.from).toBe(1);
  });

  test('leaves a blockquote after pressing Enter twice', () => {
    const {editor, input} = mountEditor();
    editor.setTextWithEntities('quoted', [{
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 6,
      pFlags: {}
    }]);
    editor.focusAtEnd(false);
    const tiptap = (editor as TiptapEditorInternals).editor;

    const pressEnter = () => input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter'
    }));
    expect(pressEnter()).toBe(false);
    expect(logicalContent(tiptap)[0].content?.[0]).toMatchObject({
      type: 'paragraph',
      content: [
        {type: 'text', text: 'quoted'},
        {type: 'hardBreak'}
      ]
    });
    expect(pressEnter()).toBe(false);

    expect(logicalContent(tiptap).map((node) => node.type)).toEqual(['blockquote', 'paragraph']);
    expect(editor.getRichValue(true, false)).toEqual({
      value: 'quoted\n',
      entities: [{
        _: 'messageEntityBlockquote',
        offset: 0,
        length: 6,
        pFlags: {collapsed: undefined}
      }],
      caretPos: -1
    });
  });

  test('uses two Shift+Enters to leave a quote when Enter is the send shortcut', () => {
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
    editor.setTextWithEntities('quoted', [{
      _: 'messageEntityBlockquote',
      offset: 0,
      length: 6,
      pFlags: {}
    }]);
    editor.focusAtEnd();

    const pressEnter = (shiftKey = false) => input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey
    }));
    pressEnter(true);
    pressEnter(true);

    expect(send).not.toHaveBeenCalled();
    expect(logicalContent((editor as TiptapEditorInternals).editor).map((node) => node.type))
    .toEqual(['blockquote', 'paragraph']);

    pressEnter();
    expect(send).toHaveBeenCalledOnce();
  });

  test('undoes and redoes editor transactions', () => {
    const {editor} = mountEditor();
    vi.useFakeTimers();
    try {
      editor.setTextWithEntities('A');
      vi.advanceTimersByTime(1000);
      editor.focusAtEnd(false);
      expect(editor.replaceSelection('B')).toBe(true);
      expect(editor.getRichValue(false, false).value).toBe('AB');

      const tiptap = (editor as TiptapEditorInternals).editor;
      expect(tiptap.commands.undo()).toBe(true);
      expect(editor.getRichValue(false, false).value).toBe('A');
      expect(tiptap.commands.redo()).toBe(true);
      expect(editor.getRichValue(false, false).value).toBe('AB');
    } finally {
      vi.useRealTimers();
    }
  });

  test('starts a fresh undo history when a draft is loaded', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('first draft');
    editor.focusAtEnd(false);
    expect(editor.replaceSelection(' changed')).toBe(true);

    editor.setTextWithEntities('second draft');
    editor.focusAtEnd(false);
    expect(editor.replaceSelection(' changed')).toBe(true);
    expect(tiptap.commands.undo()).toBe(true);
    expect(editor.getRichValue(false, false).value).toBe('second draft');
    expect(tiptap.commands.undo()).toBe(false);
  });

  test('joins blocks from the emoji panel backspace', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('first\nsecond');
    editor.restoreSelection({from: 8, to: 8}, false);
    expect(editor.deleteBackward()).toBe(true);
    expect(editor.getRichValue(false, false).value).toBe('firstsecond');
  });

  test('opens the link editor with the complete backward selection without changing content', () => {
    const onLinkEditor = vi.fn();
    const {editor} = mountEditor(undefined, {onLinkEditor});
    editor.setTextWithEntities('abcdef');
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 6, 2)));
    const before = editor.getDocument();
    expect(editor.requestLinkEditor()).toBe(true);
    expect(onLinkEditor).toHaveBeenCalledWith(expect.objectContaining({from: 2, to: 6, backward: true}));
    expect(editor.getDocument()).toEqual(before);
    expect(editor.canUndo()).toBe(false);
    expect(mountEditor().editor.requestLinkEditor()).toBe(false);
  });

  test('keeps virtual and beforeinput Backspace equal to the keyboard at a divider', () => {
    const results = ['keyboard', 'virtual', 'beforeinput'].map((source) => {
      const {editor} = mountEditor();
      const tiptap = (editor as TiptapEditorInternals).editor;
      editor.setDocument({type: 'doc', content: [{type: 'richDivider'}]});
      const position = tiptap.state.doc.content.size - 1;
      tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, position)));
      const handled = source === 'virtual' ? editor.deleteBackward() : source === 'beforeinput' ?
        tiptap.view.someProp('handleDOMEvents')!.beforeinput!(tiptap.view, new InputEvent('beforeinput', {
          cancelable: true,
          inputType: 'deleteContentBackward'
        })) : tiptap.view.someProp(
        'handleKeyDown',
        (handler) => handler(tiptap.view, new KeyboardEvent('keydown', {key: 'Backspace'}))
      );
      expect(handled).toBe(true);
      return {document: editor.getDocument(), selection: editor.captureSelection()};
    });
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  test('deletes an inlineRichAnchor with virtual Backspace and restores it with Undo', () => {
    const {editor} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: [{type: 'paragraph', content: [
        {type: 'text', text: 'A'},
        {type: 'inlineRichAnchor', attrs: {name: 'section'}},
        {type: 'text', text: 'B'}
      ]}]
    });
    const before = editor.getDocument();
    editor.restoreSelection({from: 3, to: 3}, false);

    expect(editor.deleteBackward()).toBe(true);
    expect(editor.getDocument()).toEqual({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'AB'}]}]});
    expect(editor.captureSelection()).toMatchObject({from: 2, to: 2});
    expect(editor.undo()).toBe(true);
    expect(editor.getDocument()).toEqual(before);
  });

  test.each(['readonly', 'composing', 'non-cancelable'])('does not synthesize beforeinput deletion when %s', (condition) => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setDocument({type: 'doc', content: [{type: 'richDivider'}]});
    editor.focusAtEnd();
    const before = editor.getDocument();
    if(condition === 'readonly') editor.setEditable(false);
    if(condition === 'composing') input.dispatchEvent(new CompositionEvent('compositionstart'));
    const selection = editor.captureSelection();
    const event = new InputEvent('beforeinput', {
      cancelable: condition !== 'non-cancelable',
      inputType: 'deleteContentBackward',
      isComposing: condition === 'composing'
    });
    expect(tiptap.view.someProp('handleDOMEvents')!.beforeinput!(tiptap.view, event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    expect(editor.getDocument()).toEqual(before);
    expect(editor.captureSelection()).toEqual(selection);
  });

  test('keeps beforeinput forward deletion equal to Delete at a divider boundary', () => {
    const results = [false, true].map((beforeinput) => {
      const {editor} = mountEditor();
      const tiptap = (editor as TiptapEditorInternals).editor;
      editor.setDocument({type: 'doc', content: [
        {type: 'paragraph', content: [{type: 'text', text: 'A'}]},
        {type: 'richDivider'}
      ]});
      editor.restoreSelection({from: 2, to: 2}, false);
      const handled = beforeinput ? tiptap.view.someProp('handleDOMEvents')!.beforeinput!(
        tiptap.view,
        new InputEvent('beforeinput', {cancelable: true, inputType: 'deleteContentForward'})
      ) : tiptap.view.someProp('handleKeyDown', (handler) => handler(
        tiptap.view,
        new KeyboardEvent('keydown', {key: 'Delete'})
      ));
      expect(handled).toBe(true);
      return {doc: editor.getDocument(), selection: editor.captureSelection()};
    });
    expect(results[1]).toEqual(results[0]);
  });

  const listParagraph = (text: string) => ({type: 'paragraph', content: [{type: 'text', text}]});
  const listBlock = (type: string, values: string[]) => ({
    type,
    content: values.map((value) => ({
      type: type === 'taskList' ? 'taskItem' : 'listItem',
      content: [listParagraph(value)]
    }))
  });

  for(const [previous, next] of [
    ['taskList', 'orderedList'], ['taskList', 'bulletList'],
    ['orderedList', 'taskList'], ['bulletList', 'taskList']
  ]) {
    test.each(['keydown', 'beforeinput', 'virtual'] as const)(
      `${previous} → ${next}: %s handles one Backspace once`,
      (inputKind) => {
        const {editor, input} = mountEditor();
        const tiptap = (editor as TiptapEditorInternals).editor;
        editor.setDocument({type: 'doc', content: [listBlock(previous, ['A', 'B']), listBlock(next, ['C', 'D'])]});
        let caret = 0;
        tiptap.state.doc.descendants((node, position) => {
          if(node.isText && node.text === 'C') caret = position;
        });
        editor.restoreSelection({from: caret, to: caret});
        const before = editor.getDocument();
        let changes = 0;
        tiptap.on('transaction', ({transaction}) => {if(transaction.docChanged) ++changes;});
        const backspace = () => {
          if(inputKind === 'virtual') editor.deleteBackward();
          else if(inputKind === 'beforeinput') input.dispatchEvent(new InputEvent('beforeinput', {
            bubbles: true, cancelable: true, inputType: 'deleteContentBackward'
          }));
          else input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Backspace', bubbles: true, cancelable: true}));
        };
        backspace();
        const lifted = editor.getDocument();
        expect(lifted.content?.map((node) => node.type)).toEqual([previous, 'paragraph', next]);
        expect(lifted.content?.[0]).toEqual(before.content?.[0]);
        expect(lifted.content?.[1]).toEqual(listParagraph('C'));
        expect(changes).toBe(1);
        editor.separateHistory();
        backspace();
        expect(changes).toBe(2);
        expect(editor.undo()).toBe(true);
        expect(editor.getDocument()).toEqual(lifted);
        expect(editor.undo()).toBe(true);
        expect(editor.getDocument()).toEqual(before);
        expect(editor.redo()).toBe(true);
        expect(editor.getDocument()).toEqual(lifted);
      }
    );
  }
});
