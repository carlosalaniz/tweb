// @vitest-environment ./src/tests/domEnv.ts
import type {Editor, JSONContent} from '@tiptap/core';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {AllSelection, TextSelection} from '@tiptap/pm/state';
import {CellSelection, TableMap} from '@tiptap/pm/tables';
import '@/tests/mocks/chatInputEditorTableUi';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {richTextToTiptapInlineContent} from '@components/chat/inputEditor/richMessage';
import {getChatInputTableMenuLayout} from '@components/chat/inputEditor/tableMenuPosition';
import {
  CHAT_TABLE_TITLE_NODE_NAME,
  CHAT_TABLE_WRAPPER_NODE_NAME
} from '@components/chat/inputEditor/tableSchema';
import type {ChatInputEditorOptions} from '@components/chat/inputEditor/types';
import preserveEditorSelectionOnToolbarButton from '@components/chat/inputEditor/toolbarButton';
import type {RichText} from '@layer';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {getEnabledMenuItems, handleMenuKeyDown} from '@helpers/dom/menuKeyboard';
import CustomEmojiElement from '@lib/customEmoji/element';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import I18n from '@lib/langPack';
import Modes from '@config/modes';

if(typeof Document.prototype.elementFromPoint !== 'function') {
  Object.defineProperty(Document.prototype, 'elementFromPoint', {
    configurable: true,
    value: (): Element | null => null
  });
}


function tableDocument(
  rows: string[][],
  {
    title = '',
    titleRichText,
    withHeaderRow = false
  }: {
    title?: string,
    titleRichText?: RichText,
    withHeaderRow?: boolean
  } = {}
): JSONContent {
  const titleContent = titleRichText ?
    richTextToTiptapInlineContent(titleRichText) :
    title ? [{type: 'text', text: title}] : undefined;
  return {
    type: 'doc',
    content: [{
      type: CHAT_TABLE_WRAPPER_NODE_NAME,
      content: [{
        type: CHAT_TABLE_TITLE_NODE_NAME,
        content: titleContent
      }, {
        type: 'table',
        content: rows.map((row, rowIndex) => ({
          type: 'tableRow',
          content: row.map((text) => ({
            type: withHeaderRow && rowIndex === 0 ? 'tableHeader' : 'tableCell',
            content: [{
              type: 'paragraph',
              content: text ? [{type: 'text', text}] : undefined
            }]
          }))
        }))
      }]
    }]
  };
}

function tableCellPositions(tiptap: Editor, targetIndex = 0) {
  let wrapper: ProseMirrorNode;
  let wrapperPosition = 0;
  let wrapperIndex = 0;
  tiptap.state.doc.forEach((node, offset) => {
    if(
      !wrapper &&
      node.type.name === CHAT_TABLE_WRAPPER_NODE_NAME &&
      wrapperIndex++ === targetIndex
    ) {
      wrapper = node;
      wrapperPosition = offset;
    }
  });
  expect(wrapper!).toBeTruthy();
  const title = wrapper!.firstChild;
  const table = wrapper!.lastChild;
  expect(title?.type.name).toBe(CHAT_TABLE_TITLE_NODE_NAME);
  expect(table?.type.name).toBe('table');
  const titlePosition = wrapperPosition + 1;
  const tablePosition = titlePosition + title!.nodeSize;
  const map = TableMap.get(table!);
  return {
    map,
    positions: map.map.map((position) => tablePosition + 1 + position),
    table: table!,
    tablePosition,
    title: title!,
    titlePosition,
    wrapper: wrapper!,
    wrapperPosition
  };
}

function selectedTableCellPosition(tiptap: Editor) {
  const {positions} = tableCellPositions(tiptap);
  return positions.find((position) => {
    const cell = tiptap.state.doc.nodeAt(position);
    return !!cell &&
      tiptap.state.selection.from > position &&
      tiptap.state.selection.to < position + cell.nodeSize;
  });
}

function terminalParagraphPosition(tiptap: Editor) {
  const terminal = tiptap.state.doc.lastChild!;
  expect(terminal.type.name).toBe('paragraph');
  expect(terminal.content.size).toBe(0);
  return tiptap.state.doc.content.size - terminal.nodeSize;
}

function findMenuButton(menu: HTMLElement, labelKey: Parameters<typeof I18n.format>[0]) {
  const label = I18n.format(labelKey, true);
  return Array.from(menu.querySelectorAll<HTMLElement>('.btn-menu-item')).find((button) => (
    button.getAttribute('aria-label') === label
  ));
}

function menuButton(menu: HTMLElement, labelKey: Parameters<typeof I18n.format>[0]) {
  const label = I18n.format(labelKey, true);
  const button = findMenuButton(menu, labelKey);
  expect(button, `button with aria-label "${label}"`).toBeTruthy();
  return button!;
}

function menuButtonIcon(menu: HTMLElement, labelKey: Parameters<typeof I18n.format>[0]) {
  return findMenuButton(menu, labelKey)
  ?.querySelector<HTMLElement>('.btn-menu-item-icon:not(.btn-menu-item-icon-right)')
  ?.dataset.icon;
}

function tableMenu(ownerDocument: Document = document) {
  return ownerDocument.querySelector<HTMLElement>('.chat-input-table-menu')!;
}

function pressKey(
  target: EventTarget,
  key: string,
  {shiftKey = false}: {shiftKey?: boolean} = {}
) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    shiftKey
  });
  target.dispatchEvent(event);
  return event;
}

function pointerEvent(
  type: string,
  {
    clientX = 0,
    clientY = 0,
    pointerId = 1,
    shiftKey = false
  }: {
    clientX?: number,
    clientY?: number,
    pointerId?: number,
    shiftKey?: boolean
  } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX,
    clientY,
    shiftKey
  });
  Object.defineProperties(event, {
    isPrimary: {value: true},
    pointerId: {value: pointerId}
  });
  return event as PointerEvent;
}

function clickGrip(input: HTMLElement, pointerId = 1) {
  const grip = input.querySelector<HTMLButtonElement>('.chat-input-table-grip');
  expect(grip).toBeTruthy();
  grip!.dispatchEvent(pointerEvent('pointerdown', {pointerId}));
  document.dispatchEvent(pointerEvent('pointerup', {pointerId}));
  return grip!;
}

function mockTableGeometry(
  input: HTMLElement,
  rows: number,
  columns: number,
  tableIndex = 0
) {
  const wrapper = input.querySelectorAll<HTMLElement>(
    '.chat-input-table-wrapper'
  )[tableIndex];
  const scroll = wrapper.firstElementChild as HTMLElement;
  const table = wrapper.querySelector<HTMLTableElement>('table.chat-input-table')!;
  const tableLeft = 16;
  const tableTop = 16;
  const cellWidth = 80;
  const cellHeight = 40;
  const tableWidth = columns * cellWidth;
  const tableHeight = rows * cellHeight;
  let reads = 0;
  const geometry = (
    x: number,
    y: number,
    width: number,
    height: number
  ) => () => {
    ++reads;
    return new DOMRect(x, y, width, height);
  };

  wrapper.getBoundingClientRect = geometry(
    0,
    0,
    tableWidth + tableLeft,
    tableHeight + tableTop
  );
  scroll.getBoundingClientRect = geometry(
    tableLeft,
    tableTop,
    tableWidth,
    tableHeight
  );
  table.getBoundingClientRect = geometry(
    tableLeft,
    tableTop,
    tableWidth,
    tableHeight
  );
  Array.from(table.rows).forEach((row, rowIndex) => {
    row.getBoundingClientRect = geometry(
      tableLeft,
      tableTop + rowIndex * cellHeight,
      tableWidth,
      cellHeight
    );
    Array.from(row.cells).forEach((cell, columnIndex) => {
      cell.getBoundingClientRect = geometry(
        tableLeft + columnIndex * cellWidth,
        tableTop + rowIndex * cellHeight,
        cellWidth,
        cellHeight
      );
    });
  });
  Array.from(table.querySelectorAll<HTMLTableColElement>('col')).forEach((column, index) => {
    column.getBoundingClientRect = geometry(
      tableLeft + index * cellWidth,
      tableTop,
      cellWidth,
      tableHeight
    );
  });
  return () => reads;
}

async function flushTableChrome() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('chat input table menu positioning', () => {
  test('constrains a tall cell menu to the visible viewport', () => {
    const layout = getChatInputTableMenuLayout(
      {bottom: 68, height: 20, left: 366, right: 410, top: 48, width: 44},
      {height: 760, width: 360},
      {height: 676, width: 768}
    );

    expect(layout).toEqual({
      left: 208,
      maxHeight: 596,
      maxWidth: 752,
      top: 72
    });
    expect(layout.top + layout.maxHeight).toBeLessThanOrEqual(676 - 8);
  });

  test('uses visual viewport offsets and clamps the horizontal edge', () => {
    const layout = getChatInputTableMenuLayout(
      {bottom: 270, height: 20, left: 680, right: 720, top: 250, width: 40},
      {height: 240, width: 360},
      {height: 500, left: 100, top: 200, width: 620}
    );

    expect(layout.left).toBe(352);
    expect(layout.top).toBe(274);
    expect(layout.maxHeight).toBe(418);
    expect(layout.maxWidth).toBe(604);
  });

  test('opens upward only when it provides more room for a menu that cannot fit below', () => {
    const layout = getChatInputTableMenuLayout(
      {bottom: 590, height: 20, left: 300, right: 340, top: 570, width: 40},
      {height: 320, width: 240},
      {height: 676, width: 768}
    );

    expect(layout.maxHeight).toBe(558);
    expect(layout.top).toBe(246);
  });
});

describe('Tiptap table chrome regressions', () => {
  const mountEditor = useMountedChatInputEditors();

  test('capture and restore preserve a rectangular CellSelection', () => {
    const {editor, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F']
    ]))).toBe(true);

    const {map, positions} = tableCellPositions(tiptap);
    const selection = CellSelection.create(
      tiptap.state.doc,
      positions[1],
      positions[map.width + 1]
    );
    tiptap.view.dispatch(tiptap.state.tr.setSelection(selection));
    const captured = editor.captureSelection();

    expect(captured).toEqual({
      from: selection.$anchorCell.pos,
      to: selection.$headCell.pos,
      type: 'cell'
    });

    const terminal = terminalParagraphPosition(tiptap);
    editor.restoreSelection({from: terminal + 1, to: terminal + 1}, false);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);

    editor.restoreSelection(captured, false);
    expect(tiptap.state.selection).toBeInstanceOf(CellSelection);
    const restored = tiptap.state.selection as CellSelection;
    expect(restored.$anchorCell.pos).toBe(selection.$anchorCell.pos);
    expect(restored.$headCell.pos).toBe(selection.$headCell.pos);
  });

  test('renders row, column and table selectors with one grip and one range handle', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    editor.restoreSelection({from: positions[0] + 2, to: positions[0] + 2}, false);
    await flushTableChrome();

    const rows = input.querySelectorAll<HTMLButtonElement>(
      '.chat-input-table-row-selector'
    );
    const columns = input.querySelectorAll<HTMLButtonElement>(
      '.chat-input-table-column-selector'
    );
    const table = input.querySelector<HTMLButtonElement>(
      '.chat-input-table-table-selector'
    )!;
    expect(rows).toHaveLength(2);
    expect(columns).toHaveLength(3);
    expect(table.hidden).toBe(false);
    expect(input.querySelectorAll('.chat-input-table-grip')).toHaveLength(1);
    expect(input.querySelectorAll('.chat-input-table-range-handle')).toHaveLength(1);

    rows[1].dispatchEvent(pointerEvent('pointerdown', {pointerId: 10}));
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 10}));
    expect(tiptap.state.selection).toBeInstanceOf(CellSelection);
    expect((tiptap.state.selection as CellSelection).isRowSelection()).toBe(true);

    columns[2].dispatchEvent(pointerEvent('pointerdown', {pointerId: 11}));
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 11}));
    expect((tiptap.state.selection as CellSelection).isColSelection()).toBe(true);

    table.dispatchEvent(pointerEvent('pointerdown', {pointerId: 12}));
    const selection = tiptap.state.selection as CellSelection;
    expect(selection.isRowSelection()).toBe(true);
    expect(selection.isColSelection()).toBe(true);
  });

  test('does not open a context menu and applies actions through the unified grip', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      positions[0],
      positions[1]
    )));
    await flushTableChrome();

    const firstCell = tiptap.view.nodeDOM(positions[0]) as HTMLTableCellElement;
    const contextMenu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true
    });
    firstCell.dispatchEvent(contextMenu);
    expect(contextMenu.defaultPrevented).toBe(false);
    expect(input.ownerDocument.querySelector('.chat-input-table-menu')).toBeNull();

    clickGrip(input, 20);
    const menu = tableMenu(input.ownerDocument);
    expect(menu.hidden).toBe(false);
    expect(menu.querySelector('.btn-menu-item-text')?.textContent).toBeTruthy();
    menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlign'
    ).click();
    const alignmentSubmenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    expect(alignmentSubmenu).toBeTruthy();
    menuButton(
      alignmentSubmenu,
      'Chat.Input.Editor.Toolbar.TableAlignCenter'
    ).click();
    positions.slice(0, 2).forEach((position) => {
      expect(tiptap.state.doc.nodeAt(position)?.attrs.align).toBe('center');
    });
    expect(tiptap.state.doc.nodeAt(positions[2])?.attrs.align).toBeNull();

    clickGrip(input, 21);
    menuButton(menu, 'Chat.Input.Editor.Toolbar.TableHeaderCell').click();
    positions.slice(0, 2).forEach((position) => {
      expect(tiptap.state.doc.nodeAt(position)?.type.name).toBe('tableHeader');
    });
    expect(tiptap.state.doc.nodeAt(positions[2])?.type.name).toBe('tableCell');
  });

  test('keeps delete column visible for a full-column range selection', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D'],
      ['E', 'F']
    ]))).toBe(true);
    const {map, positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      positions[0],
      positions[map.width * (map.height - 1)]
    )));
    await flushTableChrome();

    clickGrip(input, 22);
    const menu = tableMenu(input.ownerDocument);
    const deleteCells = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableDeleteCells'
    );
    const mergeCells = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableUniteCells'
    );
    const buttons = Array.from(menu.querySelectorAll<HTMLElement>('.btn-menu-item'));
    expect(buttons.indexOf(deleteCells)).toBeLessThan(buttons.indexOf(mergeCells));

    deleteCells.click();
    const deleteSubmenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const deleteColumn = menuButton(
      deleteSubmenu,
      'Chat.Input.Editor.Toolbar.TableDeleteColumn'
    );
    expect(Array.from(deleteSubmenu.querySelectorAll<HTMLElement>(
      '.btn-menu-item'
    )).some((button) => (
      button.getAttribute('aria-label') === I18n.format(
        'Chat.Input.Editor.Toolbar.TableDeleteRows',
        true
      )
    ))).toBe(false);

    deleteColumn.click();
    expect(tableCellPositions(tiptap).map.width).toBe(1);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
  });

  test('collapses cell selections after structural table changes', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['', ''],
      ['', '']
    ]))).toBe(true);
    let {positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      positions[0]
    )));

    expect(editor.addTableColumnAfter()).toBe(true);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
    expect(tiptap.state.selection.empty).toBe(true);
    expect(input.querySelector('.selectedCell')).toBeNull();

    positions = tableCellPositions(tiptap).positions;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      positions[0]
    )));
    expect(editor.deleteTableRow()).toBe(true);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
    expect(tiptap.state.selection.empty).toBe(true);
    expect(input.querySelector('.selectedCell')).toBeNull();
  });

  test('the single range handle supports pointer and keyboard resizing', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);
    const {map, positions, tablePosition} = tableCellPositions(tiptap);
    editor.restoreSelection({from: positions[0] + 2, to: positions[0] + 2}, false);
    mockTableGeometry(input, 2, 2);
    await flushTableChrome();

    clickGrip(input, 30);
    const menu = tableMenu(input.ownerDocument);
    expect(menu.hidden).toBe(false);
    const beforeEscape = tiptap.state.selection;
    const escape = pressKey(
      input.querySelector<HTMLButtonElement>('.chat-input-table-grip')!,
      'Escape'
    );
    expect(escape.defaultPrevented).toBe(true);
    expect(menu.hidden).toBe(false);
    expect(menu.classList.contains('active')).toBe(false);
    expect(tiptap.state.selection.eq(beforeEscape)).toBe(true);

    const handle = input.querySelector<HTMLButtonElement>(
      '.chat-input-table-range-handle'
    )!;
    expect(handle.hidden).toBe(false);
    expect(handle.tabIndex).toBe(0);
    handle.dispatchEvent(pointerEvent('pointerdown', {
      clientX: 96,
      clientY: 56,
      pointerId: 31
    }));
    document.dispatchEvent(pointerEvent('pointermove', {
      clientX: 136,
      clientY: 76,
      pointerId: 31
    }));
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 31}));
    let selection = tiptap.state.selection as CellSelection;
    expect(map.rectBetween(
      selection.$anchorCell.pos - tablePosition - 1,
      selection.$headCell.pos - tablePosition - 1
    )).toEqual({bottom: 2, left: 0, right: 2, top: 0});

    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      positions[0]
    )));
    await flushTableChrome();
    const resize = pressKey(handle, 'ArrowRight');
    expect(resize.defaultPrevented).toBe(true);
    selection = tiptap.state.selection as CellSelection;
    expect(map.rectBetween(
      selection.$anchorCell.pos - tablePosition - 1,
      selection.$headCell.pos - tablePosition - 1
    )).toEqual({bottom: 1, left: 0, right: 2, top: 0});
  });

  test('closes range selection around merged cells before offering merge', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
      ['G', 'H', 'I']
    ]))).toBe(true);

    let data = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      data.positions[data.map.width],
      data.positions[data.map.width + 1]
    )));
    expect(editor.mergeTableCells()).toBe(true);
    data = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      data.positions[1],
      data.positions[data.map.width * 2 + 1]
    )));
    await flushTableChrome();

    const handle = input.querySelector<HTMLButtonElement>(
      '.chat-input-table-range-handle'
    )!;
    expect(pressKey(handle, 'ArrowDown').defaultPrevented).toBe(true);
    const selection = tiptap.state.selection as CellSelection;
    expect(data.map.rectBetween(
      selection.$anchorCell.pos - data.tablePosition - 1,
      selection.$headCell.pos - data.tablePosition - 1
    )).toEqual({bottom: 3, left: 0, right: 2, top: 0});

    clickGrip(input, 40);
    expect(menuButton(
      tableMenu(input.ownerDocument),
      'Chat.Input.Editor.Toolbar.TableUniteCells'
    )).toBeTruthy();
  });

  test('whole-table selector exposes table actions and safely deletes the table', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    editor.restoreSelection({from: positions[0] + 2, to: positions[0] + 2}, false);
    await flushTableChrome();

    input.querySelector<HTMLButtonElement>('.chat-input-table-table-selector')!
    .dispatchEvent(pointerEvent('pointerdown', {pointerId: 50}));
    clickGrip(input, 51);
    const menu = tableMenu(input.ownerDocument);
    expect(menu.hidden).toBe(false);
    expect(menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableStriped'
    )).toBeTruthy();
    expect(menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableBorderless'
    )).toBeTruthy();
    expect(Array.from(menu.querySelectorAll<HTMLElement>(
      ':scope > .btn-menu-item'
    )).some((button) => (
      button.getAttribute('aria-label') === I18n.format(
        'Chat.Input.Editor.Toolbar.TableDeleteCells',
        true
      )
    ))).toBe(false);

    menuButton(menu, 'Chat.Input.Editor.Toolbar.TableDelete').click();
    expect(tiptap.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(tiptap.state.doc.childCount).toBe(1);
  });

  test('drags a selected row with the unified grip and preserves its selection', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A1', 'A2'],
      ['B1', 'B2']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    editor.restoreSelection({from: positions[0] + 2, to: positions[0] + 2}, false);
    mockTableGeometry(input, 2, 2);
    await flushTableChrome();

    const rows = input.querySelectorAll<HTMLButtonElement>(
      '.chat-input-table-row-selector'
    );
    rows[1].dispatchEvent(pointerEvent('pointerdown', {
      clientX: 8,
      clientY: 76,
      pointerId: 60
    }));
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 60}));
    await flushTableChrome();

    const grip = input.querySelector<HTMLButtonElement>('.chat-input-table-grip')!;
    expect(grip.classList.contains('is-draggable')).toBe(true);
    grip.dispatchEvent(pointerEvent('pointerdown', {
      clientX: 96,
      clientY: 76,
      pointerId: 61
    }));
    document.dispatchEvent(pointerEvent('pointermove', {
      clientX: 96,
      clientY: 20,
      pointerId: 61
    }));
    expect(input.querySelector<HTMLElement>(
      '.chat-input-table-drop-indicator'
    )?.hidden).toBe(false);
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 61}));

    const reorderedTable = tableCellPositions(tiptap).table;
    expect(reorderedTable.child(0).textContent).toBe('B1B2');
    expect(reorderedTable.child(1).textContent).toBe('A1A2');
    expect((tiptap.state.selection as CellSelection).isRowSelection()).toBe(true);
  });

  test('renders the editable title and table with the Instant View hierarchy', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [['Revenue', '$42']],
      {title: 'Quarterly report'}
    ))).toBe(true);

    const table = input.querySelector<HTMLTableElement>('table.chat-input-table');
    const title = input.querySelector<HTMLElement>('.chat-input-table-title');
    const block = title?.parentElement;
    const surface = title?.nextElementSibling as HTMLElement;
    const scroll = surface?.firstElementChild as HTMLElement;
    expect(table?.caption).toBeNull();
    expect(block?.dataset.chatInputTableWrapper).toBe('');
    expect(surface?.classList.contains(
      'chat-input-table-wrapper'
    )).toBe(true);
    expect(block?.children[1]).toBe(surface);
    expect(scroll?.firstElementChild).toBe(table);
    expect(table?.style.minWidth).toBe('128px');
    expect(surface?.style.minWidth).toBe('');
    expect(title?.hasAttribute('contenteditable')).toBe(false);
    expect(title?.closest('[contenteditable="true"]')).toBe(input);
    expect(title?.dataset.placeholder).toBe(I18n.format(
      'Chat.Input.Editor.Table.TitlePlaceholder',
      true
    ));
    expect(title?.textContent).toBe('Quarterly report');

    const {title: titleNode, titlePosition} = tableCellPositions(tiptap);
    expect(tiptap.view.posAtDOM(title!, 0)).toBe(titlePosition + 1);
    tiptap.view.dispatch(tiptap.state.tr.insertText(
      'Edited directly',
      titlePosition + 1,
      titlePosition + 1 + titleNode.content.size
    ));
    expect(editor.getTableTitle()).toBe('Edited directly');
    expect(title?.textContent).toBe('Edited directly');
  });

  test('rounds each active frame corner only at the matching table edge', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
      ['G', 'H', 'I']
    ]))).toBe(true);
    mockTableGeometry(input, 3, 3);
    const {positions} = tableCellPositions(tiptap);
    const frame = input.querySelector<HTMLElement>(
      '.chat-input-table-active-cell-frame'
    )!;
    const cornerClasses = [
      'has-top-left-radius',
      'has-top-right-radius',
      'has-bottom-right-radius',
      'has-bottom-left-radius'
    ];
    const select = async(anchor: number, head = anchor) => {
      tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
        tiptap.state.doc,
        positions[anchor],
        positions[head]
      )));
      await flushTableChrome();
      return cornerClasses.filter((className) => frame.classList.contains(className));
    };

    expect(await select(0)).toEqual(['has-top-left-radius']);
    expect(await select(0, 2)).toEqual([
      'has-top-left-radius',
      'has-top-right-radius'
    ]);
    expect(await select(4)).toEqual([]);
    expect(await select(8)).toEqual(['has-bottom-right-radius']);
    expect(await select(0, 8)).toEqual(cornerClasses);
  });

  test('synchronizes the active cell frame with pointer interaction outside ProseMirror selection', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['A']]))).toBe(true);
    mockTableGeometry(input, 1, 1);
    const {positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      positions[0] + 2
    )));
    await flushTableChrome();

    const cell = input.querySelector<HTMLTableCellElement>('td')!;
    const frame = input.querySelector<HTMLElement>('.chat-input-table-active-cell-frame')!;
    cell.dispatchEvent(pointerEvent('mousedown', {pointerId: 70}));
    await flushTableChrome();
    expect(frame.hidden).toBe(false);

    const selection = tiptap.state.selection;
    document.body.dispatchEvent(pointerEvent('pointerdown', {pointerId: 71}));
    expect(tiptap.state.selection.eq(selection)).toBe(true);
    expect(frame.hidden).toBe(true);

    cell.dispatchEvent(pointerEvent('mousedown', {pointerId: 72}));
    await flushTableChrome();
    expect(tiptap.state.selection.eq(selection)).toBe(true);
    expect(frame.hidden).toBe(false);
  });

  test('keeps a cell selection active while a selection-preserving toolbar button is held', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['A', 'B']]))).toBe(true);
    mockTableGeometry(input, 1, 2);
    const {positions} = tableCellPositions(tiptap);
    const selection = CellSelection.create(
      tiptap.state.doc,
      positions[0],
      positions[1]
    );
    tiptap.view.dispatch(tiptap.state.tr.setSelection(selection));
    await flushTableChrome();

    const frame = input.querySelector<HTMLElement>('.chat-input-table-active-cell-frame')!;
    const button = document.createElement('button');
    preserveEditorSelectionOnToolbarButton(button);
    document.body.append(button);
    try {
      button.dispatchEvent(pointerEvent('pointerdown', {pointerId: 78}));
      button.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        cancelable: true
      }));
      await flushTableChrome();

      expect(tiptap.state.selection.eq(selection)).toBe(true);
      expect(frame.hidden).toBe(false);
      expect(document.activeElement).not.toBe(button);
    } finally {
      button.remove();
    }
  });

  test('opens the cell menu without selecting the cell text', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['A', 'B']]))).toBe(true);
    mockTableGeometry(input, 1, 2);
    const {positions} = tableCellPositions(tiptap);
    const caret = TextSelection.create(tiptap.state.doc, positions[0] + 2);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(caret));
    await flushTableChrome();

    clickGrip(input, 74);

    expect(tableMenu().hidden).toBe(false);
    expect(tiptap.state.selection).toBeInstanceOf(TextSelection);
    expect(tiptap.state.selection.eq(caret)).toBe(true);
  });

  test('keeps the active cell when the menu overlay only dismisses the menu', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['A']]))).toBe(true);
    mockTableGeometry(input, 1, 1);
    const {positions} = tableCellPositions(tiptap);
    const caret = TextSelection.create(tiptap.state.doc, positions[0] + 2);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(caret));
    await flushTableChrome();

    clickGrip(input, 75);
    const menu = tableMenu();
    const frame = input.querySelector<HTMLElement>('.chat-input-table-active-cell-frame')!;
    const overlay = input.ownerDocument.querySelector<HTMLElement>('.btn-menu-overlay')!;
    expect(frame.hidden).toBe(false);

    overlay.dispatchEvent(pointerEvent('pointerdown', {pointerId: 76}));
    overlay.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {
      bubbles: true,
      cancelable: true
    }));

    expect(menu.classList.contains('active')).toBe(false);
    expect(tiptap.state.selection.eq(caret)).toBe(true);
    expect(frame.hidden).toBe(false);
  });

  test('moves the active frame to the pressed cell before model selection catches up', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['A', 'B']]))).toBe(true);
    mockTableGeometry(input, 1, 2);
    const {positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      positions[0] + 2
    )));
    await flushTableChrome();

    const cells = input.querySelectorAll<HTMLTableCellElement>('td');
    const frame = input.querySelector<HTMLElement>('.chat-input-table-active-cell-frame')!;
    expect(frame.style.left).toBe('16px');

    cells[1].dispatchEvent(pointerEvent('mousedown', {pointerId: 73}));

    expect(tiptap.state.selection.from).toBe(positions[0] + 2);
    expect(frame.style.left).toBe('96px');
  });

  test('focuses the real table-title node and leaves an editable ProseMirror caret in it', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [['Revenue', '$42']],
      {title: 'Quarterly report'}
    ))).toBe(true);

    const title = input.querySelector<HTMLElement>('.chat-input-table-title')!;
    const {title: titleNode, titlePosition} = tableCellPositions(tiptap);
    const caret = titlePosition + 1 + titleNode.content.size;
    editor.restoreSelection({from: caret, to: caret}, false);
    tiptap.view.focus();

    expect(document.activeElement).toBe(input);
    expect(tiptap.state.selection.$from.parent.type.name)
    .toBe(CHAT_TABLE_TITLE_NODE_NAME);
    const selection = document.getSelection()!;
    expect(selection.anchorNode && title.contains(selection.anchorNode)).toBe(true);

    tiptap.view.dispatch(tiptap.state.tr.insertText(' updated'));
    expect(editor.getTableTitle()).toBe(title.textContent);
    expect(editor.getTableTitle()).toContain(' updated');
  });

  test('inserts the tdesktop 3 by 3 table with a header row and puts selected text in the first cell', () => {
    const {editor, tiptap} = mountEditor();
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: 'Quarterly report',
          marks: [{type: 'bold'}]
        }]
      }]
    })).toBe(true);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      1,
      17
    )));

    expect(editor.insertTable()).toBe(true);
    const {
      positions,
      table,
      title,
      wrapper
    } = tableCellPositions(tiptap);
    expect(wrapper.type.name).toBe(CHAT_TABLE_WRAPPER_NODE_NAME);
    expect(title.type.name).toBe(CHAT_TABLE_TITLE_NODE_NAME);
    expect(title.content.size).toBe(0);
    expect(TableMap.get(table).width).toBe(3);
    expect(TableMap.get(table).height).toBe(3);
    const firstRowCellTypes: string[] = [];
    table.firstChild?.forEach((cell) => firstRowCellTypes.push(cell.type.name));
    expect(firstRowCellTypes).toEqual([
      'tableHeader',
      'tableHeader',
      'tableHeader'
    ]);
    expect(table.firstChild?.firstChild?.textContent).toBe('Quarterly report');
    expect(selectedTableCellPosition(tiptap)).toBe(positions[0]);
  });

  test('keeps imported rich-title marks when the ProseMirror title is edited', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [['Value']],
      {
        title: 'Quarterly',
        titleRichText: {
          _: 'textBold',
          text: {_: 'textPlain', text: 'Quarterly'}
        }
      }
    ))).toBe(true);

    const title = input.querySelector<HTMLElement>('.chat-input-table-title')!;
    const strong = title.querySelector('strong');
    expect(strong?.textContent).toBe('Quarterly');

    let data = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.insertText(
      'Updated',
      data.titlePosition + 1,
      data.titlePosition + 1 + data.title.content.size
    ));
    data = tableCellPositions(tiptap);

    expect(data.title.textContent).toBe('Updated');
    expect(data.title.firstChild?.marks.map((mark) => mark.type.name))
    .toEqual(['bold']);
    expect(title.querySelector('strong')?.textContent).toBe('Updated');
    expect(editor.getRichMessage().output.blocks[0]).toMatchObject({
      _: 'pageBlockTable',
      title: {
        _: 'textBold',
        text: {_: 'textPlain', text: 'Updated'}
      }
    });
  });

  test('shows localized context placeholders for an empty title, header, and cell', async() => {
    const {editor, input} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [
        ['', 'Filled'],
        ['', '']
      ],
      {withHeaderRow: true}
    ))).toBe(true);
    await flushTableChrome();

    const title = input.querySelector<HTMLElement>('.chat-input-table-title');
    expect(title?.dataset.placeholder)
    .toBe(I18n.format('Chat.Input.Editor.Table.TitlePlaceholder', true));
    expect(title?.classList.contains('chat-input-table-title-empty')).toBe(true);
    expect(title?.classList.contains('chat-input-context-placeholder')).toBe(true);
    expect(title?.classList.contains('chat-input-context-placeholder-empty')).toBe(true);
    expect(title?.querySelector('.chat-input-context-placeholder-label')?.classList.contains('text-bold'))
    .toBe(true);
    const headers = input.querySelectorAll<HTMLElement>(
      'th [data-chat-input-paragraph]'
    );
    const cells = input.querySelectorAll<HTMLElement>(
      'td [data-chat-input-paragraph]'
    );
    expect(headers[0].dataset.placeholder).toBe(
      I18n.format('Chat.Input.Editor.Table.HeaderPlaceholder', true)
    );
    expect(headers[0].classList.contains('chat-input-context-placeholder-empty')).toBe(true);
    expect(headers[0].classList.contains('chat-input-context-placeholder-centered')).toBe(true);
    expect(headers[0].querySelector('.chat-input-context-placeholder-label')?.textContent)
    .toBe(I18n.format('Chat.Input.Editor.Table.HeaderPlaceholder', true));
    expect(headers[1].dataset.placeholder).toBeUndefined();
    cells.forEach((cell) => {
      expect(cell.dataset.placeholder).toBe(
        I18n.format('Chat.Input.Editor.Table.CellPlaceholder', true)
      );
      expect(cell.classList.contains('chat-input-context-placeholder-empty')).toBe(true);
      expect(cell.classList.contains('chat-input-context-placeholder-centered')).toBe(true);
      expect(cell.querySelector('.chat-input-context-placeholder-label')?.textContent)
      .toBe(I18n.format('Chat.Input.Editor.Table.CellPlaceholder', true));
    });
  });

  test('anchors the caret before an aligned empty-cell placeholder', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([['']]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    const cell = tiptap.state.doc.nodeAt(positions[0])!;
    tiptap.view.dispatch(tiptap.state.tr.setNodeMarkup(
      positions[0],
      undefined,
      {...cell.attrs, align: 'center'}
    ));
    await flushTableChrome();

    const paragraph = input.querySelector<HTMLElement>(
      'td [data-table-cell-placeholder]'
    )!;
    const label = paragraph.querySelector<HTMLElement>(
      '.chat-input-context-placeholder-label'
    )!;
    const event = new MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      cancelable: true
    });
    label.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(tiptap.state.selection.from).toBe(positions[0] + 2);
    expect(document.getSelection()?.anchorNode).toBe(paragraph);
    expect(document.getSelection()?.anchorOffset).toBe(0);
  });

  test('does not rewrite cell placeholder attributes when the table node updates', async() => {
    const {editor, input} = mountEditor();
    expect(editor.insertTable()).toBe(true);
    await flushTableChrome();

    const attributeMutations: MutationRecord[] = [];
    const observer = new MutationObserver((mutations) => {
      attributeMutations.push(...mutations);
    });
    observer.observe(input, {
      attributeFilter: ['data-placeholder', 'data-table-cell-placeholder'],
      attributes: true,
      subtree: true
    });

    expect(editor.setTableTitle('Metrics')).toBe(true);
    await flushTableChrome();
    observer.disconnect();

    expect(attributeMutations).toEqual([]);
  });

  test('does not refresh unrelated table chrome while typing in another table', async() => {
    const {editor, input, tiptap} = mountEditor();
    const firstTable = tableDocument([['Unrelated']]).content![0];
    const secondTable = tableDocument([['Active']]).content![0];
    expect(editor.setDocument({
      type: 'doc',
      content: [
        firstTable,
        {type: 'paragraph'},
        secondTable
      ]
    })).toBe(true);

    const {positions} = tableCellPositions(tiptap, 1);
    editor.restoreSelection({
      from: positions[0] + 2,
      to: positions[0] + 2
    }, false);
    await flushTableChrome();
    expect(tiptap.state.selection.from).toBe(positions[0] + 2);

    const firstTableGeometryReads = mockTableGeometry(input, 1, 1, 0);
    const secondTableGeometryReads = mockTableGeometry(input, 1, 1, 1);
    tiptap.view.dispatch(tiptap.state.tr.insertText('!'));
    await flushTableChrome();

    expect(firstTableGeometryReads()).toBe(0);
    expect(secondTableGeometryReads()).toBeGreaterThan(0);
  });

  test('shows every table as selected when the whole editor document is selected', async() => {
    const {editor, input, tiptap} = mountEditor();
    const firstTable = tableDocument([['First']]).content![0];
    const secondTable = tableDocument([['Second']]).content![0];
    expect(editor.setDocument({
      type: 'doc',
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Before'}]},
        firstTable,
        {type: 'paragraph', content: [{type: 'text', text: 'Between'}]},
        secondTable,
        {type: 'paragraph'}
      ]
    })).toBe(true);
    mockTableGeometry(input, 1, 1, 0);
    mockTableGeometry(input, 1, 1, 1);

    editor.restoreSelection({from: 2, to: 2}, false);
    input.querySelector<HTMLElement>('[data-chat-input-paragraph]')!
    .dispatchEvent(pointerEvent('pointerdown', {pointerId: 95}));
    tiptap.view.dispatch(tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc)));
    await flushTableChrome();

    const frames = Array.from(input.querySelectorAll<HTMLElement>(
      '.chat-input-table-active-cell-frame'
    ));
    expect(frames).toHaveLength(2);
    expect(frames.every((frame) => !frame.hidden)).toBe(true);
    expect(frames.every((frame) => (
      frame.classList.contains('has-top-left-radius') &&
      frame.classList.contains('has-top-right-radius') &&
      frame.classList.contains('has-bottom-right-radius') &&
      frame.classList.contains('has-bottom-left-radius')
    ))).toBe(true);
    expect(Array.from(input.querySelectorAll<HTMLElement>(
      '.chat-input-table-grip'
    )).every((grip) => grip.hidden)).toBe(true);

    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      2
    )));
    await flushTableChrome();
    expect(Array.from(input.querySelectorAll<HTMLElement>(
      '.chat-input-table-active-cell-frame'
    )).every((frame) => frame.hidden)).toBe(true);
  });

  test('Backspace in the terminal sentinel after a table never deletes the table', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);

    const wrapperBefore = tableCellPositions(tiptap).wrapper.toJSON();
    const terminal = terminalParagraphPosition(tiptap);
    editor.restoreSelection({from: terminal + 1, to: terminal + 1}, false);

    const event = pressKey(input, 'Backspace');
    expect(event.defaultPrevented).toBe(true);
    expect(tiptap.state.doc.firstChild?.type.name).toBe(CHAT_TABLE_WRAPPER_NODE_NAME);
    expect(tiptap.state.doc.firstChild?.toJSON()).toEqual(wrapperBefore);
    expect(tiptap.state.doc.childCount).toBe(2);
    expect(tiptap.state.selection.$from.index(0)).toBe(0);
    terminalParagraphPosition(tiptap);
  });

  test('keeps standard Enter behavior inside a table', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [
        ['A', 'B'],
        ['C', 'D']
      ],
      {title: 'Title'}
    ))).toBe(true);

    const title = input.querySelector<HTMLElement>('.chat-input-table-title')!;
    const data = tableCellPositions(tiptap);
    const titleEnd = data.titlePosition + 1 + data.title.content.size;
    editor.restoreSelection({from: titleEnd, to: titleEnd}, false);
    expect(pressKey(title, 'Enter').defaultPrevented).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    expect(selectedTableCellPosition(tiptap)).toBe(positions[0]);

    expect(pressKey(input, 'Enter').defaultPrevented).toBe(true);
    expect(tiptap.state.doc.nodeAt(positions[0])?.childCount).toBe(1);
    expect(tiptap.state.doc.nodeAt(positions[0])?.firstChild?.toJSON()).toMatchObject({
      content: [{type: 'hardBreak'}, {type: 'text', text: 'A'}],
      type: 'paragraph'
    });
    expect(selectedTableCellPosition(tiptap)).toBe(positions[0]);

    for(let index = 0; index < 8; ++index) {
      expect(pressKey(input, 'Enter').defaultPrevented).toBe(true);
    }
    const multilineCell = tiptap.state.doc.nodeAt(positions[0])!;
    expect(multilineCell.childCount).toBe(1);
    expect(multilineCell.firstChild?.childCount).toBe(10);
    expect(input.querySelectorAll(
      'td:first-child [data-table-cell-placeholder]'
    )).toHaveLength(0);
  });

  test('repairs legacy table cells containing placeholder paragraphs', () => {
    const {editor, tiptap} = mountEditor();
    const document = tableDocument([['']]);
    const wrapper = document.content![0];
    const table = wrapper.content![1];
    const cell = table.content![0].content![0];
    cell.content = [
      {type: 'paragraph', content: [{type: 'text', text: 'A'}]},
      {type: 'paragraph'},
      {type: 'paragraph'},
      {type: 'paragraph', content: [{type: 'text', text: 'B'}]}
    ];

    expect(editor.setDocument(document)).toBe(true);
    const normalizedCell = tiptap.state.doc.nodeAt(
      tableCellPositions(tiptap).positions[0]
    )!;
    expect(normalizedCell.childCount).toBe(1);
    expect(normalizedCell.firstChild?.toJSON()).toEqual({
      type: 'paragraph',
      content: [
        {type: 'text', text: 'A'},
        {type: 'hardBreak'},
        {type: 'hardBreak'},
        {type: 'hardBreak'},
        {type: 'text', text: 'B'}
      ]
    });
  });

  test('links vertical navigation through title and materialized outer paragraphs', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);

    let data = tableCellPositions(tiptap);
    editor.restoreSelection({from: data.positions[0] + 2, to: data.positions[0] + 2}, false);
    expect(pressKey(input, 'ArrowUp').defaultPrevented).toBe(true);
    const title = input.querySelector<HTMLElement>('.chat-input-table-title')!;
    expect(document.activeElement).toBe(input);
    expect(tiptap.state.selection.$from.parent.type.name)
    .toBe(CHAT_TABLE_TITLE_NODE_NAME);

    expect(pressKey(title, 'ArrowUp').defaultPrevented).toBe(true);
    expect(tiptap.state.doc.child(0).type.name).toBe('paragraph');
    expect(tiptap.state.doc.child(1).type.name).toBe(CHAT_TABLE_WRAPPER_NODE_NAME);
    expect(tiptap.state.selection.$from.index(0)).toBe(0);

    expect(pressKey(input, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(tiptap.state.selection.$from.parent.type.name)
    .toBe(CHAT_TABLE_TITLE_NODE_NAME);

    data = tableCellPositions(tiptap);
    const terminal = terminalParagraphPosition(tiptap);
    editor.restoreSelection({from: terminal + 1, to: terminal + 1}, false);
    expect(pressKey(input, 'ArrowUp').defaultPrevented).toBe(true);
    expect(selectedTableCellPosition(tiptap)).toBe(data.positions[data.positions.length - 1]);

    const lastCell = tiptap.state.doc.nodeAt(data.positions[data.positions.length - 1])!;
    const lastCellEnd = data.positions[data.positions.length - 1] + lastCell.nodeSize - 2;
    editor.restoreSelection({from: lastCellEnd, to: lastCellEnd}, false);
    expect(pressKey(input, 'ArrowDown').defaultPrevented).toBe(true);
    expect(tiptap.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(tiptap.state.selection.$from.index(0)).toBe(2);
    expect(tableCellPositions(tiptap).map.height).toBe(2);
  });

  test.each(['ArrowDown', 'ArrowRight'] as const)(
    'moves %s from the final table cell into the terminal paragraph without adding a row',
    (key) => {
      const {editor, input, tiptap} = mountEditor();
      expect(editor.setDocument(tableDocument([['A', 'B'], ['C', 'D']]))).toBe(true);
      const {map, positions} = tableCellPositions(tiptap);
      const lastCellPosition = positions[positions.length - 1];
      const lastCell = tiptap.state.doc.nodeAt(lastCellPosition)!;
      tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
        tiptap.state.doc,
        lastCellPosition + lastCell.nodeSize - 2
      )));

      const event = pressKey(input, key);
      expect(event.defaultPrevented).toBe(true);
      expect(tableCellPositions(tiptap).map.height).toBe(map.height);
      expect(tiptap.state.selection.$from.index(0)).toBe(tiptap.state.doc.childCount - 1);
      expect(tiptap.state.selection.$from.parent).toBe(tiptap.state.doc.lastChild);
      expect(tiptap.state.selection.from).toBe(tiptap.state.doc.content.size - 1);
    }
  );

  test('renders HTML tables and supports row and column commands with history', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(tiptap.commands.setContent([
      '<table><thead><tr><th>Name</th><th>State</th></tr></thead>',
      '<tbody><tr><td>Build</td><td>Ready</td></tr></tbody></table>'
    ].join(''))).toBe(true);

    const table = input.querySelector<HTMLTableElement>(
      '.chat-input-table-wrapper table.chat-input-table'
    );
    expect(table).toBeTruthy();
    expect(table?.rows).toHaveLength(2);
    expect(table?.rows[0].cells[0].classList.contains('chat-input-table-header')).toBe(true);
    const initial = tableCellPositions(tiptap);
    expect(tiptap.commands.setTextSelection(initial.positions[0] + 2)).toBe(true);

    expect(editor.addTableRowAfter()).toBe(true);
    expect(table?.rows).toHaveLength(3);
    expect(editor.deleteTableRow()).toBe(true);
    expect(table?.rows).toHaveLength(2);
    expect(editor.addTableColumnAfter()).toBe(true);
    expect(table?.rows[0].cells).toHaveLength(3);
    expect(editor.deleteTableColumn()).toBe(true);
    expect(table?.rows[0].cells).toHaveLength(2);
    expect(tiptap.commands.undo()).toBe(true);
    expect(table?.rows[0].cells).toHaveLength(3);
    expect(tiptap.commands.redo()).toBe(true);
    expect(table?.rows[0].cells).toHaveLength(2);
    expect(editor.deleteTable()).toBe(true);
    expect(input.querySelector('table')).toBeNull();
    expect(editor.insertTable({columns: 2, rows: 2, withHeaderRow: true})).toBe(true);
    const inserted = input.querySelector<HTMLTableElement>(
      '.chat-input-table-wrapper table.chat-input-table'
    );
    expect(inserted?.rows).toHaveLength(2);
    expect(inserted?.rows[0].cells).toHaveLength(2);
    expect(inserted?.rows[0].cells[0].tagName).toBe('TH');
    expect(inserted?.rows[0].cells[0].style.verticalAlign).toBe('');

    const {positions: insertedPositions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      insertedPositions[0],
      insertedPositions[1]
    )));
    expect(editor.canMergeTableCells()).toBe(true);
    expect(editor.mergeTableCells()).toBe(true);
    expect(inserted?.rows[0].cells).toHaveLength(1);
    expect(editor.canSplitTableCell()).toBe(true);
    expect(editor.splitTableCell()).toBe(true);
    expect(inserted?.rows[0].cells).toHaveLength(2);
  });

  test('inserts a table into a completely empty editor in one stable transaction', async() => {
    const {editor, tiptap} = mountEditor();
    let documentTransactions = 0;
    tiptap.on('transaction', ({transaction}) => {
      if(transaction.docChanged) ++documentTransactions;
    });

    expect(editor.insertTable()).toBe(true);
    expect(Array.from({length: tiptap.state.doc.childCount}, (_value, index) => (
      tiptap.state.doc.child(index).type.name
    ))).toEqual(['chatTableWrapper', 'paragraph']);
    expect(editor.isEmpty()).toBe(true);
    expect(editor.isPlaceholderEmpty()).toBe(false);
    expect(editor.getRichValue().value).toEqual(expect.any(String));
    expect(tiptap.view.dom.querySelector('td.chat-input-table-active-cell')).toBeNull();
    expect(tiptap.view.dom.querySelector('.chat-input-table-active-cell-frame')).not.toBeNull();
    const inserted = tiptap.state.doc.toJSON();

    await flushTableChrome();
    expect(tiptap.state.doc.toJSON()).toEqual(inserted);
    expect(documentTransactions).toBe(1);

    expect(editor.undo()).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(1);
    expect(tiptap.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(editor.redo()).toBe(true);
    expect(tiptap.state.doc.toJSON()).toEqual(inserted);

    expect(editor.setTableTitle('Only a title')).toBe(true);
    expect(editor.getTableTitle()).toBe('Only a title');
    expect(editor.getDocument().content?.[0].content?.[0].content?.[0].text).toBe('Only a title');
    expect(editor.isEmpty()).toBe(false);
    expect(editor.getRichMessage().input.blocks).toMatchObject([{
      _: 'pageBlockTable',
      title: {_: 'textPlain', text: 'Only a title'}
    }]);
  });

  test('reports table insertability after every editor-state transition', async() => {
    const onStateChange = vi.fn();
    const {editor, tiptap} = mountEditor({onStateChange});

    expect(editor.canInsertTable()).toBe(true);

    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'codeBlock',
        attrs: {language: null},
        content: [{type: 'text', text: 'const answer = 42;'}]
      }]
    })).toBe(true);
    await Promise.resolve();
    expect(onStateChange).toHaveBeenCalled();
    expect(editor.canInsertTable()).toBe(false);

    expect(editor.setDocument(tableDocument([['Cell']]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    onStateChange.mockClear();
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      positions[0] + 2
    )));
    await Promise.resolve();
    expect(onStateChange).toHaveBeenCalledOnce();
    expect(editor.canInsertTable()).toBe(false);

    const trailing = tiptap.state.doc.lastChild!;
    const trailingPosition = tiptap.state.doc.content.size - trailing.nodeSize + 1;
    onStateChange.mockClear();
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      trailingPosition
    )));
    await Promise.resolve();
    expect(onStateChange).toHaveBeenCalledOnce();
    expect(editor.canInsertTable()).toBe(true);
  });

  test('moves selected inline atoms into the first table cell through their text fallback', () => {
    vi.mocked(CustomEmojiElement.create).mockImplementation(() => Object.assign(
      document.createElement('span'),
      {destroy: vi.fn()}
    ) as any);
    vi.mocked(CustomEmojiRendererElement.create).mockImplementation(() => Object.assign(
      document.createElement('div'),
      {add: vi.fn(), destroy: vi.fn(), forceRender: vi.fn()}
    ) as any);
    const {editor, tiptap} = mountEditor();
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'customEmoji',
          attrs: {
            documentId: '42',
            emoji: '🔥'
          }
        }, {
          type: 'inlineMath',
          attrs: {source: 'x^2'}
        }]
      }]
    })).toBe(true);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc,
      1,
      3
    )));

    expect(editor.insertTable()).toBe(true);
    expect(tableCellPositions(tiptap).table.firstChild?.firstChild?.textContent).toBe('🔥x^2');
    expect(tiptap.state.doc.textContent).not.toContain('\ufffc');
  });

  test('Escape cancels an active range-handle pointer session', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    editor.restoreSelection({
      from: positions[0] + 2,
      to: positions[0] + 2
    }, false);
    mockTableGeometry(input, 2, 2);
    await flushTableChrome();

    const tableWrapper = input.querySelector<HTMLElement>(
      '.chat-input-table-wrapper'
    )!;
    const handle = input.querySelector<HTMLButtonElement>(
      '.chat-input-table-range-handle'
    )!;
    handle.dispatchEvent(pointerEvent('pointerdown', {
      clientX: 96,
      clientY: 56,
      pointerId: 31
    }));
    document.dispatchEvent(pointerEvent('pointermove', {
      clientX: 136,
      clientY: 36,
      pointerId: 31
    }));
    const selectionBeforeEscape = tiptap.state.selection;
    expect(selectionBeforeEscape).toBeInstanceOf(CellSelection);
    expect(tableWrapper.classList.contains('chat-input-table-range-dragging')).toBe(true);

    expect(pressKey(document, 'Escape').defaultPrevented).toBe(true);
    expect(tableWrapper.classList.contains('chat-input-table-range-dragging')).toBe(false);

    document.dispatchEvent(pointerEvent('pointermove', {
      clientX: 136,
      clientY: 76,
      pointerId: 31
    }));
    expect(tiptap.state.selection.eq(selectionBeforeEscape)).toBe(true);
  });

  test('portals an accessible menu and uses plural deletion labels', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A1', 'A2'],
      ['B1', 'B2'],
      ['C1', 'C2']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    const rowSelection = CellSelection.create(
      tiptap.state.doc,
      positions[0],
      positions[3]
    );
    expect(rowSelection.isRowSelection()).toBe(true);
    expect(rowSelection.isColSelection()).toBe(false);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(rowSelection));
    await flushTableChrome();

    const grip = clickGrip(input, 41);
    await flushTableChrome();

    const menu = tableMenu();
    expect(menu).toBeTruthy();
    expect(menu.hidden).toBe(false);
    expect(menu.classList.contains('btn-menu')).toBe(true);
    expect(menu.querySelector('.btn-menu-item')).not.toBeNull();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(grip.getAttribute('aria-haspopup')).toBe('menu');
    expect(grip.getAttribute('aria-expanded')).toBe('true');

    const rootLabels = Array.from(
      menu.querySelectorAll<HTMLElement>(':scope > .btn-menu-item')
    ).map((button) => button.getAttribute('aria-label'));
    expect(rootLabels.slice(0, 7)).toEqual([
      'Chat.Input.Editor.Toolbar.TableAddCells',
      'Chat.Input.Editor.Toolbar.TableAlign',
      'Chat.Input.Editor.Toolbar.TableDeleteCells',
      'Chat.Input.Editor.Toolbar.TableUniteCells',
      'Chat.Input.Editor.Toolbar.TableHeaderCell',
      'Chat.Input.Editor.Toolbar.TableBorderless',
      'Chat.Input.Editor.Toolbar.TableStriped'
    ].map((label) => I18n.format(label as Parameters<typeof I18n.format>[0], true)));
    expect(menuButtonIcon(
      menu,
      'Chat.Input.Editor.Toolbar.TableAddCells'
    )).toBe('table_add');
    expect(menuButtonIcon(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlign'
    )).toBe('align_left');
    expect(menuButtonIcon(
      menu,
      'Chat.Input.Editor.Toolbar.TableUniteCells'
    )).toBe('merge_horizontal');
    expect(menuButtonIcon(
      menu,
      'Chat.Input.Editor.Toolbar.TableBorderless'
    )).toBe('table');
    expect(menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableUniteCells'
    ).previousElementSibling?.tagName).toBe('HR');
    expect(menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableBorderless'
    ).previousElementSibling?.tagName).toBe('HR');

    const alignmentTrigger = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlign'
    );
    alignmentTrigger.click();
    await flushTableChrome();
    const alignmentSubmenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const alignmentItems = Array.from(
      alignmentSubmenu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    );
    expect(alignmentItems).toHaveLength(6);
    expect(alignmentItems.every((item) => (
      item.getAttribute('aria-checked') === 'true' ||
      item.getAttribute('aria-checked') === 'false'
    ))).toBe(true);
    expect(alignmentItems.filter((item) => item.getAttribute('aria-checked') === 'true'))
    .toHaveLength(2);
    expect(alignmentItems.map((item) => (
      item.querySelector<HTMLElement>('.btn-menu-item-icon')?.dataset.icon
    ))).toEqual([
      'align_left_edge',
      'align_horizontal_center',
      'align_right_edge',
      'align_top',
      'align_vertical_center',
      'align_bottom'
    ]);

    alignmentItems[0].focus();
    pressKey(alignmentItems[0], 'ArrowDown');
    expect(document.activeElement).toBe(alignmentItems[1]);
    expect(pressKey(alignmentItems[1], 'Escape').defaultPrevented).toBe(true);
    expect(alignmentSubmenu.classList.contains('active')).toBe(false);
    expect(document.activeElement).toBe(alignmentTrigger);

    alignmentTrigger.click();
    await flushTableChrome();
    const reopenedAlignmentSubmenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    expect(reopenedAlignmentSubmenu.querySelectorAll(
      '.chat-input-table-menu-check'
    )).toHaveLength(2);
    expect(Array.from(reopenedAlignmentSubmenu.querySelectorAll<HTMLElement>(
      '[aria-checked="true"]'
    )).every((item) => (
      item.querySelectorAll('.chat-input-table-menu-check').length === 1
    ))).toBe(true);
    expect(pressKey(reopenedAlignmentSubmenu, 'Escape').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(alignmentTrigger);

    const deleteCellsTrigger = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableDeleteCells'
    );
    deleteCellsTrigger.click();
    await flushTableChrome();
    const deleteSubmenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const deleteRowsLabel = I18n.format(
      'Chat.Input.Editor.Toolbar.TableDeleteRows',
      true
    );
    const deleteRows = Array.from(
      deleteSubmenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    ).find((button) => button.getAttribute('aria-label') === deleteRowsLabel);
    expect(deleteRows).toBeTruthy();
    expect(findMenuButton(
      deleteSubmenu,
      'Chat.Input.Editor.Toolbar.TableDeleteColumns'
    )).toBeUndefined();

    expect(pressKey(deleteRows!, 'Escape').defaultPrevented).toBe(true);
    expect(deleteSubmenu.classList.contains('active')).toBe(false);
    expect(document.activeElement).toBe(deleteCellsTrigger);
    pressKey(menu, 'Escape');
    expect(menu.hidden).toBe(false);
    expect(menu.classList.contains('active')).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(grip.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(grip);
  });

  test('uses visual title edges for ArrowUp and ArrowDown before leaving the title', () => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument(
      [['A', 'B']],
      {title: 'Table title'}
    ))).toBe(true);
    const {titlePosition} = tableCellPositions(tiptap);
    editor.restoreSelection({
      from: titlePosition + 3,
      to: titlePosition + 3
    }, false);
    const endOfTextblock = vi.spyOn(tiptap.view, 'endOfTextblock')
    .mockReturnValue(false);

    const beforeDown = tiptap.state.selection;
    expect(pressKey(input, 'ArrowDown').defaultPrevented).toBe(false);
    expect(endOfTextblock).toHaveBeenLastCalledWith('down');
    expect(tiptap.state.selection.eq(beforeDown)).toBe(true);
    expect(tiptap.state.selection.$from.parent.type.name)
    .toBe(CHAT_TABLE_TITLE_NODE_NAME);

    const beforeUp = tiptap.state.selection;
    expect(pressKey(input, 'ArrowUp').defaultPrevented).toBe(false);
    expect(endOfTextblock).toHaveBeenLastCalledWith('up');
    expect(tiptap.state.selection.eq(beforeUp)).toBe(true);
    expect(tiptap.state.selection.$from.parent.type.name)
    .toBe(CHAT_TABLE_TITLE_NODE_NAME);
  });

  test.each(['scroll', 'resize'] as const)(
    'restores grip focus when a keyboard-open menu closes on viewport %s',
    async(viewportEvent) => {
      const {editor, input, tiptap} = mountEditor();
      expect(editor.setDocument(tableDocument([['A', 'B']]))).toBe(true);
      const {positions} = tableCellPositions(tiptap);
      editor.restoreSelection({
        from: positions[0] + 2,
        to: positions[0] + 2
      }, false);
      await flushTableChrome();

      const grip = input.querySelector<HTMLButtonElement>('.chat-input-table-grip')!;
      grip.focus();
      expect(pressKey(grip, 'Enter').defaultPrevented).toBe(true);
      await flushTableChrome();
      const menu = tableMenu();
      expect(menu.hidden).toBe(false);
      expect(menu.contains(document.activeElement)).toBe(true);

      if(viewportEvent === 'scroll') {
        document.dispatchEvent(new Event('scroll'));
      } else {
        window.dispatchEvent(new Event('resize'));
      }
      await flushTableChrome();

      expect(menu.hidden).toBe(false);
      expect(menu.classList.contains('active')).toBe(false);
      expect(grip.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(grip);
    }
  );

  test('groups alignment controls and preserves their radio state', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A', 'B'],
      ['C', 'D']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    const firstCell = tiptap.state.doc.nodeAt(positions[0])!;
    const explicitLeft = tiptap.state.tr.setNodeMarkup(
      positions[0],
      undefined,
      {...firstCell.attrs, align: 'left'}
    );
    tiptap.view.dispatch(explicitLeft.setSelection(CellSelection.create(
      explicitLeft.doc,
      positions[0]
    )));
    await flushTableChrome();

    clickGrip(input, 51);
    await flushTableChrome();
    let menu = tableMenu();
    const alignmentTrigger = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlign'
    );
    expect(alignmentTrigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(findMenuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlignLeft'
    )).toBeUndefined();
    alignmentTrigger.click();
    await flushTableChrome();
    let submenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const alignLeft = menuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableAlignLeft'
    );
    expect(alignLeft.getAttribute('aria-checked')).toBe('true');
    expect(alignLeft.querySelector('.chat-input-table-menu-check')).toBeTruthy();
    const alignmentLabels = Array.from(
      submenu.querySelectorAll<HTMLElement>('.btn-menu-item')
    ).map((button) => button.getAttribute('aria-label'));
    expect(alignmentLabels).toEqual([
      'Chat.Input.Editor.Toolbar.TableAlignLeft',
      'Chat.Input.Editor.Toolbar.TableAlignCenter',
      'Chat.Input.Editor.Toolbar.TableAlignRight',
      'Chat.Input.Editor.Toolbar.TableAlignTop',
      'Chat.Input.Editor.Toolbar.TableAlignMiddle',
      'Chat.Input.Editor.Toolbar.TableAlignBottom'
    ].map((label) => I18n.format(label as Parameters<typeof I18n.format>[0], true)));
    expect(menuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableAlignTop'
    ).previousElementSibling?.tagName).toBe('HR');
    pressKey(submenu, 'Escape');
    pressKey(menu, 'Escape');

    const secondCell = tiptap.state.doc.nodeAt(positions[1])!;
    const mixed = tiptap.state.tr.setNodeMarkup(
      positions[1],
      undefined,
      {...secondCell.attrs, align: 'center'}
    );
    tiptap.view.dispatch(mixed.setSelection(CellSelection.create(
      mixed.doc,
      positions[0],
      positions[1]
    )));
    await flushTableChrome();
    clickGrip(input, 52);
    await flushTableChrome();
    menu = tableMenu();
    menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAlign'
    ).click();
    await flushTableChrome();
    submenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;

    const horizontalLabels = [
      'Chat.Input.Editor.Toolbar.TableAlignLeft',
      'Chat.Input.Editor.Toolbar.TableAlignCenter',
      'Chat.Input.Editor.Toolbar.TableAlignRight'
    ] as const;
    expect(horizontalLabels.map((label) => (
      findMenuButton(submenu, label)?.getAttribute('aria-checked')
    ))).toEqual(['false', 'false', 'false']);
  });

  test('clears a stale row axis after returning to an ordinary cell', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A1', 'A2'],
      ['B1', 'B2'],
      ['C1', 'C2']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    editor.restoreSelection({
      from: positions[0] + 2,
      to: positions[0] + 2
    }, false);
    mockTableGeometry(input, 3, 2);
    await flushTableChrome();

    const rows = input.querySelectorAll<HTMLButtonElement>(
      '.chat-input-table-row-selector'
    );
    rows[1].dispatchEvent(pointerEvent('pointerdown', {pointerId: 61}));
    document.dispatchEvent(pointerEvent('pointerup', {pointerId: 61}));
    expect((tiptap.state.selection as CellSelection).isRowSelection()).toBe(true);

    editor.restoreSelection({
      from: positions[0] + 2,
      to: positions[0] + 2
    }, false);
    await flushTableChrome();
    const wholeTable = CellSelection.create(
      tiptap.state.doc,
      positions[0],
      positions[positions.length - 1]
    );
    expect(wholeTable.isRowSelection()).toBe(true);
    expect(wholeTable.isColSelection()).toBe(true);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(wholeTable));
    await flushTableChrome();

    clickGrip(input, 62);
    await flushTableChrome();
    const menu = tableMenu();
    expect(findMenuButton(menu, 'Chat.Input.Editor.Toolbar.TableMoveUp')).toBeUndefined();
    expect(findMenuButton(menu, 'Chat.Input.Editor.Toolbar.TableMoveDown')).toBeUndefined();
    expect(findMenuButton(menu, 'Chat.Input.Editor.Toolbar.TableMoveLeft')).toBeUndefined();
    expect(findMenuButton(menu, 'Chat.Input.Editor.Toolbar.TableMoveRight')).toBeUndefined();
  });

  test('keeps nested actions usable and restores trigger focus', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A1', 'A2'],
      ['B1', 'B2'],
      ['C1', 'C2']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    const middleRow = CellSelection.create(
      tiptap.state.doc,
      positions[2],
      positions[3]
    );
    expect(middleRow.isRowSelection()).toBe(true);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(middleRow));
    await flushTableChrome();

    clickGrip(input, 71);
    await flushTableChrome();
    const menu = tableMenu();
    const addCellsTrigger = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableAddCells'
    );
    const moveTrigger = menuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableMove'
    );
    expect(addCellsTrigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(moveTrigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(findMenuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableColumnLeft'
    )).toBeUndefined();
    expect(findMenuButton(
      menu,
      'Chat.Input.Editor.Toolbar.TableMoveUp'
    )).toBeUndefined();
    expect(document.body.querySelector('.chat-input-table-submenu')).toBeNull();

    addCellsTrigger.click();
    await flushTableChrome();
    let submenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    expect(submenu).toBeTruthy();
    expect(submenu.hidden).toBe(false);
    expect(submenu.getAttribute('role')).toBe('menu');
    expect(Array.from(
      submenu.querySelectorAll<HTMLElement>('.btn-menu-item')
    ).map((button) => button.getAttribute('aria-label'))).toEqual([
      'Chat.Input.Editor.Toolbar.TableRowAbove',
      'Chat.Input.Editor.Toolbar.TableRowBelow',
      'Chat.Input.Editor.Toolbar.TableColumnLeft',
      'Chat.Input.Editor.Toolbar.TableColumnRight'
    ].map((label) => I18n.format(label as Parameters<typeof I18n.format>[0], true)));
    expect(Array.from(
      submenu.querySelectorAll<HTMLElement>('.btn-menu-item')
    ).map((item) => (
      item.querySelector<HTMLElement>('.btn-menu-item-icon')?.dataset.icon
    ))).toEqual([
      'arrow_up',
      'arrow_down',
      'arrow_left_square_add',
      'arrow_right_square_add'
    ]);
    const insertColumn = menuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableColumnLeft'
    );
    expect(insertColumn.previousElementSibling?.tagName).toBe('HR');
    expect(menu.contains(insertColumn)).toBe(false);
    insertColumn.focus();
    expect(pressKey(insertColumn, 'Escape').defaultPrevented).toBe(true);
    expect(submenu.classList.contains('active')).toBe(false);
    expect(document.activeElement).toBe(addCellsTrigger);

    moveTrigger.click();
    await flushTableChrome();
    submenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const moveUp = menuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableMoveUp'
    );
    expect(findMenuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableMoveDown'
    )).toBeTruthy();
    moveUp.focus();
    pressKey(moveUp, 'Escape');
    expect(submenu.classList.contains('active')).toBe(false);
    expect(document.activeElement).toBe(moveTrigger);

    clickGrip(input, 72);
    await flushTableChrome();
    menuButton(
      tableMenu(),
      'Chat.Input.Editor.Toolbar.TableAddCells'
    ).click();
    await flushTableChrome();
    submenu = document.body.querySelector<HTMLElement>(
      '.chat-input-table-submenu.active'
    )!;
    const addColumn = menuButton(
      submenu,
      'Chat.Input.Editor.Toolbar.TableColumnLeft'
    );
    addColumn.dispatchEvent(pointerEvent('pointerdown', {pointerId: 73}));
    addColumn.dispatchEvent(pointerEvent('pointerup', {pointerId: 73}));
    addColumn.click();
    await flushTableChrome();
    expect(tableCellPositions(tiptap).map.width).toBe(3);
  });

  test('a key the menu controller already handled is not handled again by the table menu', async() => {
    const {editor, input, tiptap} = mountEditor();
    expect(editor.setDocument(tableDocument([
      ['A1', 'A2'],
      ['B1', 'B2']
    ]))).toBe(true);
    const {positions} = tableCellPositions(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(
      CellSelection.create(tiptap.state.doc, positions[0], positions[1])
    ));
    await flushTableChrome();

    clickGrip(input, 81);
    await flushTableChrome();
    const menu = tableMenu();
    const items = getEnabledMenuItems(menu);
    expect(items.length).toBeGreaterThan(3);
    const borderless = menuButton(menu, 'Chat.Input.Editor.Toolbar.TableBorderless');
    expect(items).toContain(borderless);

    // The keyboard layer's menu controller listens on document first and cancels handled keys;
    // the table-chrome mock controller does not attach that listener, so install it directly.
    const controller = (event: KeyboardEvent) => handleMenuKeyDown(event, menu);
    document.addEventListener('keydown', controller, true);
    Modes.a11y = true;
    try {
      items[0].focus();
      pressKey(items[0], 'ArrowDown');
      expect(document.activeElement).toBe(items[1]);

      let clicks = 0;
      borderless.addEventListener('click', () => ++clicks);
      borderless.focus();
      pressKey(borderless, 'Enter');
      expect(clicks).toBe(1);
    } finally {
      Modes.a11y = false;
      document.removeEventListener('keydown', controller, true);
    }
  });
});
