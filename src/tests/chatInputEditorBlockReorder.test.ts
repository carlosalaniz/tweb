// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  TiptapEditorInternals,
  tableDocument
} from '@/tests/helpers/chatInputEditorHarness';
import type {Editor} from '@tiptap/core';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {TextSelection} from '@tiptap/pm/state';
import {TOUCH_HOLD_DURATION} from '@helpers/dom/touchHold';

const listItem = (text: string, value: number) => ({
  type: 'listItem',
  attrs: {value},
  content: [{type: 'paragraph', content: [{type: 'text', text}]}]
});

function mockRect(element: HTMLElement, top: number, {height = 40, left = 0, width = 200} = {}) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
    toJSON: () => ({})
  });
}

function pointerEvent(
  type: string,
  pointerId: number,
  clientY: number,
  clientX = 1,
  pointerType = 'mouse'
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX,
    clientY
  });
  Object.defineProperties(event, {
    isPrimary: {value: true},
    pointerId: {value: pointerId},
    pointerType: {value: pointerType}
  });
  return event;
}

function dispatchBlockClick(
  tiptap: Editor,
  target: HTMLElement,
  position: number,
  {clientX = 1, clientY = 20, shiftKey = false} = {}
) {
  const event = new MouseEvent('click', {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX,
    clientY,
    shiftKey
  });
  Object.defineProperty(event, 'target', {value: target});
  let handled = false;
  tiptap.view.someProp('handleClick', (handleClick) => {
    handled = !!handleClick(tiptap.view, position, event);
    return handled;
  });
  return handled;
}

function pressReorderKey(input: HTMLElement, key: 'ArrowDown' | 'ArrowUp') {
  input.dispatchEvent(new KeyboardEvent('keydown', {
    altKey: true,
    bubbles: true,
    cancelable: true,
    key,
    shiftKey: true
  }));
}

function withElementFromPoint(
  resolver: (clientX: number, clientY: number) => Element | null,
  run: () => void
) {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: vi.fn(resolver)
  });
  try {
    run();
  } finally {
    if(descriptor) Object.defineProperty(document, 'elementFromPoint', descriptor);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  }
}

function selectedTexts(input: HTMLElement) {
  return [...input.querySelectorAll<HTMLElement>('.chat-input-block-selected')]
  .map((element) => element.textContent);
}

function childItems(tiptap: Editor, parent: ProseMirrorNode, firstChildPos: number, topOffset = 0, count = parent.childCount) {
  const positions: number[] = [];
  const elements: HTMLElement[] = [];
  let position = firstChildPos;
  for(let index = 0; index < count; ++index) {
    positions.push(position);
    const element = tiptap.view.nodeDOM(position) as HTMLElement;
    elements.push(element);
    mockRect(element, topOffset + index * 40);
    position += parent.child(index).nodeSize;
  }
  return {elements, positions};
}

describe('Tiptap chat input editor: BlockReorder', () => {
  const {mountEditor, logicalTopLevelText} = useChatInputEditorHarness();

  function mountExpanded(options?: Parameters<typeof mountEditor>[1]) {
    const {editor, input} = mountEditor(undefined, options);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const expanded = document.createElement('div');
    expanded.className = 'chat-input is-message-input-expanded';
    input.before(expanded);
    expanded.append(input);
    return {editor, input, tiptap};
  }

  test.each([
    {
      name: 'closed details',
      block: {
        type: 'details',
        attrs: {open: false},
        content: [
          {type: 'detailsSummary', content: [{type: 'text', text: 'More'}]},
          {
            type: 'detailsBody',
            content: [
              {type: 'paragraph', content: [{type: 'text', text: 'Content'}]},
              {type: 'paragraph', content: [{type: 'text', text: 'Nested'}]}
            ]
          }
        ]
      }
    },
    {
      name: 'list',
      block: {
        type: 'bulletList',
        content: [{
          type: 'listItem',
          content: [
            {type: 'paragraph', content: [{type: 'text', text: 'Content'}]},
            {
              type: 'bulletList',
              content: [{
                type: 'listItem',
                content: [{type: 'paragraph', content: [{type: 'text', text: 'Nested'}]}]
              }]
            }
          ]
        }]
      }
    },
    {
      name: 'quote',
      block: {
        type: 'blockquote',
        content: [
          {type: 'paragraph', content: [{type: 'text', text: 'Content'}]},
          {type: 'paragraph', content: [{type: 'text', text: 'Nested'}]}
        ]
      }
    },
    {
      name: 'table',
      block: tableDocument([['Content', 'Nested']], false).content![0]
    }
  ])('moves a top-level $name atomically and keeps the text selection', ({block}) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Before'}]},
        block,
        {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
      ]
    })).toBe(true);

    const canonicalBlock = tiptap.state.doc.child(1).toJSON();
    let contentPosition = -1;
    tiptap.state.doc.descendants((node, position) => {
      if(node.isText && node.text === 'Content') {
        contentPosition = position;
        return false;
      }
    });
    expect(contentPosition).toBeGreaterThan(0);
    editor.restoreSelection({from: contentPosition, to: contentPosition}, false);

    expect(editor.moveBlockUp()).toBe(true);
    expect(tiptap.state.doc.child(0).toJSON()).toEqual(canonicalBlock);
    expect(tiptap.state.selection.$from.index(0)).toBe(0);

    expect(editor.undo()).toBe(true);
    expect(tiptap.state.doc.child(1).toJSON()).toEqual(canonicalBlock);
    expect(editor.moveBlockDown()).toBe(true);
    expect(tiptap.state.doc.child(2).toJSON()).toEqual(canonicalBlock);
    expect(tiptap.state.selection.$from.index(0)).toBe(2);
    expect(editor.moveBlockDown()).toBe(false);
  });

  test('selects a top-level block without blocking caret placement and keeps keyboard reordering', () => {
    const {editor, input, tiptap} = mountExpanded();
    editor.setTextWithEntities('First\nSecond\nThird');

    const secondPosition = tiptap.state.doc.child(0).nodeSize + 1;
    const secondElement = tiptap.view.nodeDOM(tiptap.state.doc.child(0).nodeSize) as HTMLElement;
    expect(dispatchBlockClick(tiptap, secondElement, secondPosition)).toBe(false);
    expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Second');
    expect(input.querySelector('.chat-input-block-drag-handle')).toBeNull();
    expect(input.querySelector('.chat-input-block-drag-anchor')).toBeNull();
    expect(input.getAttribute('aria-keyshortcuts')).toBe(
      'Alt+Shift+ArrowUp Alt+Shift+ArrowDown'
    );

    editor.restoreSelection({from: secondPosition, to: secondPosition}, false);
    const thirdPosition = tiptap.state.doc.child(0).nodeSize + tiptap.state.doc.child(1).nodeSize + 1;
    editor.restoreSelection({from: thirdPosition, to: thirdPosition}, false);
    expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Third');
    editor.restoreSelection({from: secondPosition, to: secondPosition}, false);
    pressReorderKey(input, 'ArrowUp');

    expect(logicalTopLevelText(tiptap)).toEqual(['Second', 'First', 'Third']);
    expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Second');

    pressReorderKey(input, 'ArrowDown');
    expect(logicalTopLevelText(tiptap)).toEqual(['First', 'Second', 'Third']);
  });

  test('can disable frame block selection and reordering', () => {
    const {editor, input, tiptap} = mountExpanded({enableBlockSelection: false});
    editor.setTextWithEntities('First\nSecond\nThird');

    const secondPosition = tiptap.state.doc.child(0).nodeSize + 1;
    editor.restoreSelection({from: secondPosition, to: secondPosition}, false);
    expect(input.querySelector('.chat-input-block-selected')).toBeNull();
    expect(input.getAttribute('aria-keyshortcuts')).toBeNull();

    pressReorderKey(input, 'ArrowUp');
    expect(logicalTopLevelText(tiptap)).toEqual(['First', 'Second', 'Third']);
  });

  test('extends structural selection with Shift-click and moves the range atomically', () => {
    const {editor, input, tiptap} = mountExpanded();
    editor.setTextWithEntities('First\nSecond\nThird\nFourth');

    const blockElements: HTMLElement[] = [];
    let position = 0;
    for(let index = 0; index < 4; ++index) {
      blockElements.push(tiptap.view.nodeDOM(position) as HTMLElement);
      position += tiptap.state.doc.child(index).nodeSize;
    }

    expect(dispatchBlockClick(tiptap, blockElements[1], 1)).toBe(false);
    expect(dispatchBlockClick(tiptap, blockElements[3], 1, {shiftKey: true})).toBe(true);
    expect(selectedTexts(input)).toEqual(['Second', 'Third', 'Fourth']);

    pressReorderKey(input, 'ArrowUp');
    expect(logicalTopLevelText(tiptap)).toEqual(['Second', 'Third', 'Fourth', 'First']);
    expect(selectedTexts(input)).toEqual(['Second', 'Third', 'Fourth']);

    expect(editor.undo()).toBe(true);
    expect(logicalTopLevelText(tiptap)).toEqual(['First', 'Second', 'Third', 'Fourth']);
  });

  test('reorders an ordered-list item range without losing list numbering metadata', () => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'orderedList',
        attrs: {start: 7, type: 'A', reversed: true},
        content: [
          listItem('First', 7),
          listItem('Second', 9),
          listItem('Third', 12),
          listItem('Fourth', 20)
        ]
      }]
    })).toBe(true);

    const {elements, positions} = childItems(tiptap, tiptap.state.doc.child(0), 1);
    expect(dispatchBlockClick(tiptap, elements[1], positions[1] + 1)).toBe(false);
    expect(dispatchBlockClick(tiptap, elements[2], positions[2] + 1, {shiftKey: true})).toBe(true);
    expect(selectedTexts(input)).toEqual(['Second', 'Third']);

    pressReorderKey(input, 'ArrowDown');

    const reordered = tiptap.state.doc.child(0);
    expect(reordered.attrs).toMatchObject({start: 7, type: 'A', reversed: true});
    expect([...Array(reordered.childCount)].map((_, index) => reordered.child(index).textContent))
    .toEqual(['First', 'Fourth', 'Second', 'Third']);
    expect([...Array(reordered.childCount)].map((_, index) => reordered.child(index).attrs.value))
    .toEqual([7, 20, 9, 12]);
    expect(selectedTexts(input)).toEqual(['Second', 'Third']);
  });

  test('drags adjacent task items atomically and rejects a drop into the range itself', () => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'taskList',
        content: [
          {type: 'taskItem', attrs: {checked: false}, content: [{type: 'paragraph', content: [{type: 'text', text: 'First'}]}]},
          {type: 'taskItem', attrs: {checked: true}, content: [{type: 'paragraph', content: [{type: 'text', text: 'Second'}]}]},
          {type: 'taskItem', attrs: {checked: false}, content: [{type: 'paragraph', content: [{type: 'text', text: 'Third'}]}]},
          {type: 'taskItem', attrs: {checked: true}, content: [{type: 'paragraph', content: [{type: 'text', text: 'Fourth'}]}]}
        ]
      }]
    })).toBe(true);

    const {elements, positions} = childItems(tiptap, tiptap.state.doc.child(0), 1);
    const taskState = () => {
      const current = tiptap.state.doc.child(0);
      return [...Array(current.childCount)].map((_, index) => ({
        checked: current.child(index).attrs.checked,
        text: current.child(index).textContent
      }));
    };

    dispatchBlockClick(tiptap, elements[1], positions[1] + 1);
    dispatchBlockClick(tiptap, elements[2], positions[2] + 1, {shiftKey: true});
    elements[1].dispatchEvent(pointerEvent('pointerdown', 7, 60));
    elements[1].dispatchEvent(pointerEvent('pointermove', 7, 100));
    expect(input.querySelector('.chat-input-block-drop-indicator')).toBeNull();
    elements[1].dispatchEvent(pointerEvent('pointerup', 7, 100));
    expect(taskState()).toEqual([
      {checked: false, text: 'First'},
      {checked: true, text: 'Second'},
      {checked: false, text: 'Third'},
      {checked: true, text: 'Fourth'}
    ]);

    elements[1].dispatchEvent(pointerEvent('pointerdown', 8, 60));
    elements[1].dispatchEvent(pointerEvent('pointermove', 8, 1));
    expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
    elements[1].dispatchEvent(pointerEvent('pointerup', 8, 1));
    expect(taskState()).toEqual([
      {checked: true, text: 'Second'},
      {checked: false, text: 'Third'},
      {checked: false, text: 'First'},
      {checked: true, text: 'Fourth'}
    ]);
  });

  test.each([
    {
      name: 'a range',
      sourceTexts: ['Keep', 'Second', 'Third'],
      selectionFrom: 1,
      selectionTo: 2,
      remainingTexts: ['Keep']
    },
    {
      name: 'a whole source list',
      sourceTexts: ['Second', 'Third'],
      selectionFrom: 0,
      selectionTo: 1,
      remainingTexts: []
    }
  ])('moves $name between compatible ordered lists', ({
    sourceTexts,
    selectionFrom,
    selectionTo,
    remainingTexts
  }) => {
    const {editor, input, tiptap} = mountExpanded();
    const listAttrs = {start: 7, type: 'A', reversed: true};
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: listAttrs,
          content: sourceTexts.map((text, index) => listItem(text, 9 + index))
        },
        {type: 'paragraph', content: [{type: 'text', text: 'Between'}]},
        {
          type: 'orderedList',
          attrs: listAttrs,
          content: [listItem('Target first', 20), listItem('Target second', 21)]
        }
      ]
    })).toBe(true);

    const sourceList = tiptap.state.doc.child(0);
    const targetListPosition = sourceList.nodeSize + tiptap.state.doc.child(1).nodeSize;
    const {elements: sourceElements, positions: sourcePositions} = childItems(tiptap, sourceList, 1);
    const {elements: targetElements} = childItems(
      tiptap,
      tiptap.state.doc.nodeAt(targetListPosition)!,
      targetListPosition + 1,
      200
    );

    withElementFromPoint(
      (_x, y) => y < 200 ? sourceElements[selectionFrom] : targetElements[targetElements.length - 1],
      () => {
        dispatchBlockClick(tiptap, sourceElements[selectionFrom], sourcePositions[selectionFrom] + 1, {
          clientY: selectionFrom * 40 + 20
        });
        dispatchBlockClick(tiptap, sourceElements[selectionTo], sourcePositions[selectionTo] + 1, {
          clientY: selectionTo * 40 + 20,
          shiftKey: true
        });
        const sourceElement = sourceElements[selectionFrom];
        sourceElement.dispatchEvent(pointerEvent('pointerdown', 51, selectionFrom * 40 + 20));
        sourceElement.dispatchEvent(pointerEvent('pointermove', 51, 279));
        expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
        sourceElement.dispatchEvent(pointerEvent('pointerup', 51, 279));

        const lists: ProseMirrorNode[] = [];
        tiptap.state.doc.forEach((node) => {
          if(node.type.name === 'orderedList') lists.push(node);
        });
        expect(lists).toHaveLength(remainingTexts.length ? 2 : 1);
        if(remainingTexts.length) {
          expect([...Array(lists[0].childCount)].map((_, index) => lists[0].child(index).textContent))
          .toEqual(remainingTexts);
        }
        const movedTarget = lists[lists.length - 1];
        expect(movedTarget.attrs).toMatchObject(listAttrs);
        expect([...Array(movedTarget.childCount)].map((_, index) => movedTarget.child(index).textContent))
        .toEqual(['Target first', 'Target second', 'Second', 'Third']);
        expect([...Array(movedTarget.childCount)].map((_, index) => movedTarget.child(index).attrs.value))
        .toEqual([20, 21, 9 + selectionFrom, 9 + selectionTo]);
        expect(selectedTexts(input)).toEqual(['Second', 'Third']);

        expect(editor.undo()).toBe(true);
        expect(tiptap.state.doc.child(0).textContent).toBe(sourceTexts.join(''));
      }
    );
  });

  test('splits an incompatible destination list around moved items', () => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: {start: 1, type: '1', reversed: false},
          content: [listItem('Move me', 4), listItem('Keep', 8)]
        },
        {type: 'paragraph', content: [{type: 'text', text: 'Between'}]},
        {
          type: 'orderedList',
          attrs: {start: 5, type: 'A', reversed: false},
          content: [listItem('Target first', 10), listItem('Target second', 14)]
        }
      ]
    })).toBe(true);

    const original = tiptap.state.doc.toJSON();
    const sourceList = tiptap.state.doc.child(0);
    const targetListPosition = sourceList.nodeSize + tiptap.state.doc.child(1).nodeSize;
    const sourceElement = tiptap.view.nodeDOM(1) as HTMLElement;
    mockRect(sourceElement, 0);
    const {elements: targetElements} = childItems(
      tiptap,
      tiptap.state.doc.nodeAt(targetListPosition)!,
      targetListPosition + 1,
      200
    );

    withElementFromPoint((_x, y) => y < 200 ? sourceElement : targetElements[1], () => {
      dispatchBlockClick(tiptap, sourceElement, 2);
      sourceElement.dispatchEvent(pointerEvent('pointerdown', 52, 20));
      sourceElement.dispatchEvent(pointerEvent('pointermove', 52, 240));
      expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
      sourceElement.dispatchEvent(pointerEvent('pointerup', 52, 240));

      const lists: ProseMirrorNode[] = [];
      tiptap.state.doc.forEach((node) => {
        if(node.type.name === 'orderedList') lists.push(node);
      });
      expect(lists).toHaveLength(4);
      expect(lists.map((list) => list.textContent)).toEqual([
        'Keep',
        'Target first',
        'Move me',
        'Target second'
      ]);
      expect(lists.map((list) => ({
        reversed: list.attrs.reversed,
        start: list.attrs.start,
        startExplicit: list.attrs.startExplicit,
        type: list.attrs.type,
        value: list.child(0).attrs.value
      }))).toEqual([
        {reversed: false, start: 1, startExplicit: false, type: '1', value: 8},
        {reversed: false, start: 10, startExplicit: true, type: 'A', value: 10},
        {reversed: false, start: 1, startExplicit: false, type: '1', value: 4},
        {reversed: false, start: 14, startExplicit: true, type: 'A', value: 14}
      ]);
      expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Move me');
      expect(editor.undo()).toBe(true);
      expect(tiptap.state.doc.toJSON()).toEqual(original);
    });
  });

  test.each([
    {
      name: 'root',
      details: false,
      root: true,
      target: {type: 'paragraph', content: [{type: 'text', text: 'Target body'}]}
    },
    {
      name: 'quote',
      details: false,
      root: false,
      target: {
        type: 'blockquote',
        content: [{type: 'paragraph', content: [{type: 'text', text: 'Target body'}]}]
      }
    },
    {
      name: 'details body',
      details: true,
      root: false,
      target: {
        type: 'details',
        attrs: {open: true},
        content: [
          {type: 'detailsSummary', content: [{type: 'text', text: 'Summary'}]},
          {
            type: 'detailsBody',
            content: [{type: 'paragraph', content: [{type: 'text', text: 'Target body'}]}]
          }
        ]
      }
    }
  ])('moves list items into a $name block gap as a source-style list', ({
    details,
    root,
    target
  }) => {
    const {editor, input, tiptap} = mountExpanded();
    const listAttrs = {start: 7, type: 'A', reversed: true};
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: listAttrs,
          content: [listItem('Move me', 9), listItem('Keep', 12)]
        },
        target
      ]
    })).toBe(true);

    const original = tiptap.state.doc.toJSON();
    const targetPosition = tiptap.state.doc.child(0).nodeSize;
    const targetNode = tiptap.state.doc.child(1);
    const targetParentPosition = root ?
      undefined :
      details ?
        targetPosition + 1 + targetNode.child(0).nodeSize :
        targetPosition;
    const targetChildPosition = targetParentPosition === undefined ?
      targetPosition :
      targetParentPosition + 1;
    const sourceElement = tiptap.view.nodeDOM(1) as HTMLElement;
    const targetElement = tiptap.view.nodeDOM(targetChildPosition) as HTMLElement;
    mockRect(sourceElement, 0);
    mockRect(targetElement, 200);

    withElementFromPoint((_x, y) => y < 200 ? sourceElement : targetElement, () => {
      dispatchBlockClick(tiptap, sourceElement, 2);
      sourceElement.dispatchEvent(pointerEvent('pointerdown', 53, 20));
      sourceElement.dispatchEvent(pointerEvent('pointermove', 53, 239));
      expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
      sourceElement.dispatchEvent(pointerEvent('pointerup', 53, 239));

      expect(tiptap.state.doc.child(0).textContent).toBe('Keep');
      const inserted = root ?
        tiptap.state.doc.child(2) :
        details ?
          tiptap.state.doc.child(1).child(1).child(1) :
          tiptap.state.doc.child(1).child(1);
      expect(inserted.type.name).toBe('orderedList');
      expect(inserted.attrs).toMatchObject({...listAttrs, startExplicit: true});
      expect(inserted.child(0).attrs.value).toBe(9);
      expect(inserted.textContent).toBe('Move me');
      expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Move me');
      expect(editor.undo()).toBe(true);
      expect(tiptap.state.doc.toJSON()).toEqual(original);
    });
  });

  test.each([
    {
      name: 'quote',
      details: false,
      block: {
        type: 'blockquote',
        content: [{type: 'paragraph', content: [{type: 'text', text: 'Container body'}]}]
      }
    },
    {
      name: 'details body',
      details: true,
      block: {
        type: 'details',
        attrs: {open: true},
        content: [
          {type: 'detailsSummary', content: [{type: 'text', text: 'Summary'}]},
          {
            type: 'detailsBody',
            content: [{type: 'paragraph', content: [{type: 'text', text: 'Container body'}]}]
          }
        ]
      }
    }
  ])('moves a root block range into a $name through pointer-capture hit testing', ({
    block,
    details
  }) => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Move me'}]},
        block,
        {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
      ]
    })).toBe(true);

    const targetPosition = tiptap.state.doc.child(0).nodeSize;
    const target = tiptap.state.doc.child(1);
    const parentPosition = details ?
      targetPosition + 1 + target.child(0).nodeSize :
      targetPosition;
    const sourceElement = tiptap.view.nodeDOM(0) as HTMLElement;
    const targetElement = tiptap.view.nodeDOM(parentPosition + 1) as HTMLElement;
    mockRect(sourceElement, 0);
    mockRect(targetElement, 60);

    withElementFromPoint((_x, y) => y < 40 ? sourceElement : targetElement, () => {
      editor.restoreSelection({from: 2, to: 2}, false);
      dispatchBlockClick(tiptap, sourceElement, 2);

      sourceElement.dispatchEvent(pointerEvent('pointerdown', 31, 20));
      sourceElement.dispatchEvent(pointerEvent('pointermove', 31, 90));
      expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
      sourceElement.dispatchEvent(pointerEvent('pointerup', 31, 90));

      const movedContainer = tiptap.state.doc.child(0);
      const movedBody = details ? movedContainer.child(1) : movedContainer;
      expect([...Array(movedBody.childCount)]
      .map((_, index) => movedBody.child(index))
      .filter((node) => node.type.isInGroup('block'))
      .map((node) => node.textContent)).toEqual(['Container body', 'Move me']);
      expect(tiptap.state.selection.$from.parent.textContent).toBe('Move me');
      expect(selectedTexts(input)).toEqual(['Move me']);
      expect(editor.undo()).toBe(true);
      expect(tiptap.state.doc.child(0).textContent).toBe('Move me');
    });
  });

  test('rejects dropping a selected root container into its own descendant', () => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            {type: 'paragraph', content: [{type: 'text', text: 'Inside'}]},
            {type: 'paragraph', content: [{type: 'text', text: 'Nested'}]}
          ]
        },
        {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
      ]
    })).toBe(true);

    const original = tiptap.state.doc.toJSON();
    const quoteElement = tiptap.view.nodeDOM(0) as HTMLElement;
    const bodyElement = tiptap.view.nodeDOM(1) as HTMLElement;
    mockRect(quoteElement, 0, {height: 120});
    mockRect(bodyElement, 20, {height: 40, left: 16, width: 168});

    withElementFromPoint((_x, y) => y < 10 ? quoteElement : bodyElement, () => {
      dispatchBlockClick(tiptap, quoteElement, 1, {clientY: 1});
      quoteElement.dispatchEvent(pointerEvent('pointerdown', 32, 1));
      quoteElement.dispatchEvent(pointerEvent('pointermove', 32, 40));
      expect(input.querySelector('.chat-input-block-drop-indicator')).toBeNull();
      quoteElement.dispatchEvent(pointerEvent('pointerup', 32, 40));
      expect(tiptap.state.doc.toJSON()).toEqual(original);
    });
  });

  test('rejects a schema-invalid first list-item block and accepts it after the paragraph', () => {
    const {editor, input, tiptap} = mountExpanded();
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Move me'}]},
        {
          type: 'bulletList',
          content: [{
            type: 'listItem',
            content: [{type: 'paragraph', content: [{type: 'text', text: 'First paragraph'}]}]
          }]
        },
        {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
      ]
    })).toBe(true);

    const paragraphPosition = tiptap.state.doc.child(0).nodeSize + 2;
    const sourceElement = tiptap.view.nodeDOM(0) as HTMLElement;
    const paragraphElement = tiptap.view.nodeDOM(paragraphPosition) as HTMLElement;
    mockRect(sourceElement, 0);
    mockRect(paragraphElement, 60, {left: 16, width: 184});

    withElementFromPoint((_x, y) => y < 40 ? sourceElement : paragraphElement, () => {
      dispatchBlockClick(tiptap, sourceElement, 1);

      sourceElement.dispatchEvent(pointerEvent('pointerdown', 41, 20));
      sourceElement.dispatchEvent(pointerEvent('pointermove', 41, 61));
      expect(input.querySelector('.chat-input-block-drop-indicator')).toBeNull();
      sourceElement.dispatchEvent(pointerEvent('pointerup', 41, 61));
      expect(tiptap.state.doc.child(0).type.name).toBe('heading');

      sourceElement.dispatchEvent(pointerEvent('pointerdown', 42, 20));
      sourceElement.dispatchEvent(pointerEvent('pointermove', 42, 99));
      expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
      sourceElement.dispatchEvent(pointerEvent('pointerup', 42, 99));

      const movedItem = tiptap.state.doc.child(0).child(0);
      expect([...Array(movedItem.childCount)].map((_, index) => movedItem.child(index).type.name))
      .toEqual(['paragraph', 'heading']);
      expect([...Array(movedItem.childCount)].map((_, index) => movedItem.child(index).textContent))
      .toEqual(['First paragraph', 'Move me']);
      expect(movedItem.type.validContent(movedItem.content)).toBe(true);
    });
  });

  function mountThreeParagraphDragBlocks() {
    const mounted = mountExpanded();
    mounted.editor.setTextWithEntities('First\nSecond\nThird');
    const {elements: blocks} = childItems(
      mounted.tiptap,
      mounted.tiptap.state.doc,
      0,
      0,
      mounted.tiptap.state.doc.childCount - 1
    );
    return {...mounted, blocks};
  }

  test('starts a frame drag on the first mouse move and on a touch hold', () => {
    const {input, blocks} = mountThreeParagraphDragBlocks();
    const dragging = () => input.classList.contains('chat-input-block-dragging');

    blocks[1].dispatchEvent(pointerEvent('pointerdown', 1, 60, 100));

    blocks[1].dispatchEvent(pointerEvent('pointerdown', 2, 60, 1));
    expect(dragging()).toBe(false);
    blocks[1].dispatchEvent(pointerEvent('pointermove', 2, 59, 1));
    expect(dragging()).toBe(true);
    blocks[1].dispatchEvent(pointerEvent('pointerup', 2, 59, 1));

    vi.useFakeTimers();
    try {
      blocks[1].dispatchEvent(pointerEvent('pointerdown', 3, 60, 1, 'touch'));
      expect(dragging()).toBe(false);
      vi.advanceTimersByTime(TOUCH_HOLD_DURATION - 1);
      expect(dragging()).toBe(false);
      vi.advanceTimersByTime(1);
      expect(dragging()).toBe(true);
      blocks[1].dispatchEvent(pointerEvent('pointerup', 3, 60, 1, 'touch'));
    } finally {
      vi.useRealTimers();
    }
  });

  test('moves a selected top-level block only when dragging from its frame', () => {
    const {editor, input, tiptap, blocks} = mountThreeParagraphDragBlocks();
    const touchStartEvent = (clientX: number, clientY: number) => {
      const event = new Event('touchstart', {bubbles: true, cancelable: true});
      Object.defineProperty(event, 'touches', {value: [{clientX, clientY}]});
      return event;
    };

    const interiorDown = pointerEvent('pointerdown', 1, 60, 100);
    blocks[1].dispatchEvent(interiorDown);
    expect(interiorDown.defaultPrevented).toBe(false);
    expect(input.querySelector('.chat-input-block-selected')?.textContent).toBe('Second');
    expect(input.classList.contains('chat-input-block-dragging')).toBe(false);
    const secondPosition = tiptap.state.doc.child(0).nodeSize + 1;
    editor.restoreSelection({from: secondPosition, to: secondPosition}, false);

    const interiorTouchStart = touchStartEvent(100, 60);
    blocks[1].dispatchEvent(interiorTouchStart);
    expect(interiorTouchStart.defaultPrevented).toBe(false);
    const frameTouchStart = touchStartEvent(1, 60);
    blocks[1].dispatchEvent(frameTouchStart);
    expect(frameTouchStart.defaultPrevented).toBe(true);

    const touchDown = pointerEvent('pointerdown', 3, 60, 1, 'touch');
    blocks[1].dispatchEvent(touchDown);
    expect(touchDown.defaultPrevented).toBe(true);
    blocks[1].dispatchEvent(pointerEvent('pointercancel', 3, 60, 1, 'touch'));

    blocks[1].dispatchEvent(pointerEvent('pointermove', 2, 60, 1));
    expect(blocks[1].classList.contains('chat-input-block-frame-hover')).toBe(true);

    const frameDown = pointerEvent('pointerdown', 2, 60, 1);
    blocks[1].dispatchEvent(frameDown);
    expect(frameDown.defaultPrevented).toBe(true);
    blocks[1].dispatchEvent(pointerEvent('pointermove', 2, 1, 1));
    expect(input.querySelector('.chat-input-block-drop-indicator')).not.toBeNull();
    blocks[1].dispatchEvent(pointerEvent('pointerup', 2, 1, 1));

    expect(logicalTopLevelText(tiptap)).toEqual(['Second', 'First', 'Third']);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
    expect(tiptap.state.selection.$from.index(0)).toBe(0);
    expect(input.querySelector('.chat-input-block-drop-indicator')).toBeNull();
  });
});
