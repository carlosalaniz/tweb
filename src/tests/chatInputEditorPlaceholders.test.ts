// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorNodes';
import type {JSONContent} from '@tiptap/core';
import {Schema} from '@tiptap/pm/model';
import {EditorState, TextSelection, type Transaction} from '@tiptap/pm/state';
import type {EditorView} from '@tiptap/pm/view';
import {mountChatInputEditor, useMountedEditorDoc} from '@/tests/helpers/chatInputEditor';
import {
  CHAT_INPUT_PLACEHOLDER_CENTERED_CLASS,
  CHAT_INPUT_PLACEHOLDER_CLASS,
  CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS,
  CHAT_INPUT_PLACEHOLDER_LABEL_CLASS,
  ChatInputPlaceholders,
  chatInputPlaceholderAttributes,
  chatInputPlaceholdersKey,
  handleChatInputPlaceholderMouseDown,
  setChatInputPlaceholder,
  setChatInputPlaceholderEmpty
} from '@components/chat/inputEditor/placeholders';
import I18n from '@lib/langPack';
import rootScope from '@lib/rootScope';

describe('chat input placeholder subsystem', () => {
  test('creates the shared attributes for every placeholder renderer', () => {
    expect(chatInputPlaceholderAttributes('Title', {
      ariaLabel: true,
      className: 'chat-input-table-title-empty',
      empty: true
    })).toEqual({
      'aria-label': 'Title',
      'class': [
        CHAT_INPUT_PLACEHOLDER_CLASS,
        CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS,
        'chat-input-table-title-empty'
      ].join(' '),
      'data-placeholder': 'Title'
    });
  });

  test('uses the same empty-state controller for NodeView content', () => {
    const element = document.createElement('div');
    setChatInputPlaceholder(element, 'Caption', true);

    expect(element.dataset.placeholder).toBe('Caption');
    expect(element.classList.contains(CHAT_INPUT_PLACEHOLDER_CLASS)).toBe(true);
    expect(element.classList.contains(CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS)).toBe(true);

    setChatInputPlaceholderEmpty(element, false);
    expect(element.classList.contains(CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS)).toBe(false);
    expect(element.classList.contains(CHAT_INPUT_PLACEHOLDER_CLASS)).toBe(true);
  });

  test('marks centered placeholders for an in-flow caret anchor', () => {
    expect(chatInputPlaceholderAttributes('Title', {
      centered: true,
      empty: true
    }).class).toBe([
      CHAT_INPUT_PLACEHOLDER_CLASS,
      CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS,
      CHAT_INPUT_PLACEHOLDER_CENTERED_CLASS
    ].join(' '));
  });

  test('uses the model anchor when placing the caret in an empty Pullquote', () => {
    const schema = new Schema({
      nodes: {
        doc: {content: 'block+'},
        paragraph: {content: 'text*', group: 'block'},
        pullquote: {content: 'pullquoteText', group: 'block'},
        pullquoteText: {content: 'text*'},
        text: {group: 'inline'}
      }
    });
    const doc = schema.node('doc', null, [
      schema.node('pullquote', null, [schema.node('pullquoteText')]),
      schema.node('paragraph')
    ]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 5)
    });
    const root = document.createElement('div');
    const placeholder = document.createElement('div');
    const label = document.createElement('span');
    label.className = CHAT_INPUT_PLACEHOLDER_LABEL_CLASS;
    label.dataset.placeholderPosition = '2';
    placeholder.className = CHAT_INPUT_PLACEHOLDER_CENTERED_CLASS;
    placeholder.append(label);
    root.append(placeholder);
    document.body.append(root);

    const focus = vi.fn();
    let selectionFrom: number | undefined;
    const view = {
      dispatch: (transaction: Transaction) => {
        selectionFrom = transaction.selection.from;
      },
      dom: root,
      focus,
    // Pullquote decoration widgets make the DOM position ambiguous, so this stub returns the other boundary.
    posAtDOM: () => 3,
      state
    } as unknown as EditorView;
    let handled = false;
    root.addEventListener('mousedown', (event) => {
      handled = handleChatInputPlaceholderMouseDown(view, event);
    });
    const event = new MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      cancelable: true
    });
    label.dispatchEvent(event);

    expect(handled).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(selectionFrom).toBe(2);
    expect(focus).toHaveBeenCalledOnce();
    expect(document.getSelection()?.anchorNode).toBe(placeholder);
    expect(document.getSelection()?.anchorOffset).toBe(0);
    root.remove();
  });

  test('exposes one ProseMirror extension for decoration placeholders', () => {
    expect(ChatInputPlaceholders.name).toBe('chatInputPlaceholders');
  });
});

describe('inline bot placeholders', () => {
  test.each([false, true])('belongs to the username paragraph without becoming draft content (plainOnly=%s)', (plainOnly) => {
    const {editor, input, tiptap} = mountChatInputEditor({plainOnly});
    try {
      editor.setTextWithEntities('@pic ');
      const document = tiptap.state.doc.toJSON();
      editor.setInlineBotPlaceholder('Search Images');

      const paragraph = input.querySelector('.chat-input-inline-placeholder');
      expect(paragraph?.getAttribute('data-inline-placeholder')).toBe('Search Images');
      expect(paragraph?.textContent).toBe('@pic ');
      expect(input.hasAttribute('data-inline-placeholder')).toBe(false);
      expect(tiptap.state.doc.toJSON()).toEqual(document);
      expect(editor.getRichValue().value).toBe('@pic ');
      expect(editor.snapshot().doc).toEqual(document);
    } finally {
      editor.destroy();
      input.remove();
    }
  });

  test('survives caret moves and clears immediately when the query changes', () => {
    const {editor, input, tiptap} = mountChatInputEditor();
    try {
      editor.setTextWithEntities('@pic ');
      tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 6)));
      editor.setInlineBotPlaceholder('Search Images');
      expect(tiptap.state.selection.from).toBe(6);

      tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 5)));
      expect(input.querySelector('.chat-input-inline-placeholder')).not.toBeNull();

      tiptap.view.dispatch(tiptap.state.tr.insertText('cats', 6));
      expect(input.querySelector('.chat-input-inline-placeholder')).toBeNull();
      expect(editor.getRichValue().value).toBe('@pic cats');
    } finally {
      editor.destroy();
      input.remove();
    }
  });

  test('clears the hint without changing the document or its selection', () => {
    const {editor, input, tiptap} = mountChatInputEditor();
    try {
      editor.setTextWithEntities('@pic ');
      editor.setInlineBotPlaceholder('Search Images');
      const document = tiptap.state.doc;
      const selection = tiptap.state.selection;

      editor.setInlineBotPlaceholder();
      expect(input.querySelector('[data-inline-placeholder]')).toBeNull();
      expect(tiptap.state.doc).toBe(document);
      expect(tiptap.state.selection.eq(selection)).toBe(true);
    } finally {
      editor.destroy();
      input.remove();
    }
  });
});

describe('editor placeholder decorations and caching', () => {
  const setup = useMountedEditorDoc();
  const paragraph = (value = ''): JSONContent => ({
    type: 'paragraph',
    content: value ? [{type: 'text', text: value}] : undefined
  });

  test.each([0, 1, 2])('updates only the edited heading placeholder during a background edit at index %i', (index) => {
    const result = setup([1, 2, 3].map((level) => ({type: 'heading', attrs: {level}})));
    const headings = [...result.input.querySelectorAll('h1,h2,h3')];
    const positions: number[] = [];
    result.tiptap.state.doc.descendants((node, position) => {
      if(node.type.name === 'heading') positions.push(position + 1);
    });
    result.editor.restoreSelection({from: positions[(index + 1) % 3], to: positions[(index + 1) % 3]}, false);
    expect(headings.every((heading) => heading.classList.contains(CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS))).toBe(true);
    const before = result.editor.getDocument();
    result.tiptap.view.dispatch(result.tiptap.state.tr.insertText('Remote', positions[index]));
    expect([...result.input.querySelectorAll('h1,h2,h3')]).toEqual(headings);
    expect(headings.map((heading) => heading.classList.contains(CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS)))
    .toEqual([0, 1, 2].map((value) => value !== index));
    const after = result.editor.getDocument();
    expect(result.editor.undo()).toBe(true);
    expect(result.editor.getDocument()).toEqual(before);
    expect(result.editor.redo()).toBe(true);
    expect(result.editor.getDocument()).toEqual(after);
  });

  test.each(['bulletList', 'orderedList', 'taskList'] as const)('never decorates %s wrapper nodes as empty text placeholders', (type) => {
    const result = setup([{
      type,
      content: [{type: type === 'taskList' ? 'taskItem' : 'listItem', content: [paragraph()]}]
    }]);
    const wrappers = result.input.querySelectorAll('ul,ol,li');
    expect(wrappers.length).toBeGreaterThan(0);
    expect([...wrappers].every((node) => !node.hasAttribute('data-placeholder'))).toBe(true);
    expect(result.input.querySelector('.chat-input-trailing-placeholder')?.getAttribute('data-placeholder')).toBeTruthy();
  });

  test('keeps heading placeholders correct through rapid edits, deletion, splitting and joining', () => {
    const result = setup([1, 2, 3].map((level) => ({type: 'heading', attrs: {level}})));
    const empty = () => [...result.input.querySelectorAll('h1,h2,h3')]
    .map((node) => node.classList.contains(CHAT_INPUT_PLACEHOLDER_EMPTY_CLASS));
    expect(empty()).toEqual([true, true, true]);
    for(let i = 0; i < 12; ++i) {
      result.tiptap.view.dispatch(result.tiptap.state.tr.insertText('X', 1));
      expect(empty()).toEqual([false, true, true]);
      result.tiptap.view.dispatch(result.tiptap.state.tr.delete(1, 2));
      expect(empty()).toEqual([true, true, true]);
    }
    result.tiptap.view.dispatch(result.tiptap.state.tr.insertText('AB', 1));
    result.tiptap.view.dispatch(result.tiptap.state.tr.split(2));
    expect(empty()).toEqual([false, false, true, true]);
    result.tiptap.view.dispatch(result.tiptap.state.tr.join(3));
    expect(empty()).toEqual([false, true, true]);
    result.editor.restoreSelection({from: 1, to: 3}, false);
    result.tiptap.commands.deleteSelection();
    expect(empty()).toEqual([true, true, true]);
  });

  test('placeholder updates reuse unchanged subtrees and selection-only decoration results', () => {
    const result = setup(Array.from({length: 200}, (_, index) => ({type: 'heading', attrs: {level: index % 6 + 1}})));
    const plugin = chatInputPlaceholdersKey.get(result.tiptap.state)!;
    const get = (state: EditorState) => plugin.props.decorations!.call(plugin, state);
    const initial = get(result.tiptap.state);
    const selected = EditorState.create({
      schema: result.tiptap.schema,
      doc: result.tiptap.state.doc,
      selection: TextSelection.create(result.tiptap.state.doc, 3)
    });
    expect(get(selected)).toBe(initial);
    const doc = result.tiptap.state.tr.insertText('X', 1).doc;
    const rootVisit = vi.spyOn(doc, 'descendants');
    const unchangedVisit = vi.spyOn(doc.child(100), 'descendants');
    try {
      const updated = get(EditorState.create({schema: result.tiptap.schema, doc}));
      expect(updated).not.toBe(initial);
      expect(rootVisit).not.toHaveBeenCalled();
      expect(unchangedVisit).not.toHaveBeenCalled();
    } finally {
      rootVisit.mockRestore();
      unchangedVisit.mockRestore();
    }
  });

  test('placeholder cache refreshes after language apply and releases its listener on destroy', () => {
    const result = setup([{type: 'heading', attrs: {level: 1}}]);
    const before = result.input.querySelector('h1')?.getAttribute('data-placeholder');
    const format = vi.spyOn(I18n, 'format').mockReturnValue('Translated placeholder');
    const remove = vi.spyOn(rootScope, 'removeEventListener');
    try {
      rootScope.dispatchEventSingle('language_apply');
      result.tiptap.view.updateState(result.tiptap.state);
      expect(result.input.querySelector('h1')?.getAttribute('data-placeholder')).toBe('Translated placeholder');
      expect(before).not.toBe('Translated placeholder');
      result.editor.destroy();
      expect(remove).toHaveBeenCalledWith('language_apply', expect.any(Function));
    } finally {
      format.mockRestore();
      remove.mockRestore();
    }
  });

  test('cached centered placeholders keep click caret positions after preceding text grows', () => {
    const result = setup([paragraph('Before'), {type: 'pullquote', content: [{type: 'pullquoteText'}]}]);
    const initialLabel = result.input.querySelector<HTMLElement>('.chat-input-context-placeholder-label')!;
    const beforePosition = Number(initialLabel.getAttribute('data-placeholder-position'));
    result.tiptap.view.dispatch(result.tiptap.state.tr.insertText('XXX', 1));
    const label = result.input.querySelector<HTMLElement>('.chat-input-context-placeholder-label')!;
    expect(Number(label.getAttribute('data-placeholder-position'))).toBe(beforePosition + 3);
    label.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, button: 0}));
    expect(result.tiptap.state.selection.from).toBe(beforePosition + 3);
    expect(result.tiptap.state.selection.$from.parent.type.name).toBe('pullquoteText');
    expect(result.tiptap.state.selection.empty).toBe(true);
  });
});
