// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, it} from 'vitest';
import {getSortableCellTarget, getSortableGridSlot, getSortableGridTarget} from '@helpers/dom/sortable';
import putInOrder from '@helpers/array/putInOrder';

const cellSlots = [
  {left: 0, top: 0, width: 200, height: 300},
  {left: 202, top: 0, width: 100, height: 149},
  {left: 202, top: 151, width: 100, height: 149}
];

const gridSlots = [0, 1, 2, 3, 4, 5].map((idx) => ({
  left: (idx % 3) * 100,
  top: Math.floor(idx / 3) * 100,
  width: 100,
  height: 100
}));

describe('getSortableCellTarget', () => {
  it('takes the cell the point is in, however far its middle is', () => {
    expect(getSortableGridTarget(cellSlots, {x: 190, y: 140})).toBe(1);
    expect(getSortableCellTarget(cellSlots, {x: 190, y: 140})).toBe(0);
    expect(getSortableCellTarget(cellSlots, {x: 250, y: 20})).toBe(1);
    expect(getSortableCellTarget(cellSlots, {x: 300, y: 299})).toBe(2);
  });

  it('takes the nearest cell in a gap between two, or off the side of them all', () => {
    expect(getSortableCellTarget(cellSlots, {x: 250, y: 149.5})).toBe(1);
    expect(getSortableCellTarget(cellSlots, {x: 250, y: 150.5})).toBe(2);
    expect(getSortableCellTarget(cellSlots, {x: 400, y: 280})).toBe(2);
    expect(getSortableCellTarget(cellSlots, {x: -50, y: 20})).toBe(0);
  });

  it('takes only a cell that can be seen, when told which can, and none when none can', () => {
    const isSeen = (slot: {top: number}) => slot.top < 150;
    expect(getSortableCellTarget(cellSlots, {x: 250, y: 400}, isSeen)).toBe(0);
    expect(getSortableCellTarget(cellSlots, {x: 300, y: 100}, isSeen)).toBe(1);
    expect(getSortableCellTarget(cellSlots, {x: 250, y: 400}, () => false)).toBe(-1);
  });

  it('takes no cell drawn at no size, however near', () => {
    const row = [
      {left: 0, top: 0, width: 100, height: 100},
      {left: 102, top: 0, width: 0, height: 100},
      {left: 104, top: 0, width: 100, height: 100}
    ];
    expect(getSortableCellTarget(row, {x: 102, y: 50})).toBe(0);
    expect(getSortableCellTarget(row, {x: 103.5, y: 50})).toBe(2);
    expect(getSortableCellTarget(row, {x: 102, y: 50}, (slot) => slot.left > 50)).toBe(2);
  });

  it('takes the cell drawn over another where the two overlap', () => {
    const overlapping = [
      {left: 0, top: 0, width: 100, height: 100},
      {left: 50, top: 0, width: 150, height: 100}
    ];
    expect(getSortableCellTarget(overlapping, {x: 75, y: 50})).toBe(1);
    expect(getSortableCellTarget(overlapping, {x: 25, y: 50})).toBe(0);
    expect(getSortableCellTarget(overlapping, {x: 75, y: 50}, (slot) => slot.left === 0)).toBe(0);
  });

  it('follows the cells wherever they stand, right to left as well', () => {
    const rtlCells = cellSlots.map((slot) => ({...slot, left: 302 - slot.left - slot.width}));
    expect(getSortableCellTarget(rtlCells, {x: 120, y: 140})).toBe(0);
    expect(getSortableCellTarget(rtlCells, {x: 50, y: 200})).toBe(2);

    const rtlGrid = gridSlots.map((slot) => ({...slot, left: 200 - slot.left}));
    expect(getSortableGridTarget(rtlGrid, {x: 250, y: 50})).toBe(0);
    expect(getSortableGridTarget(rtlGrid, {x: 50, y: 150})).toBe(5);
  });
});

describe('getSortableGridTarget', () => {
  it('lands on the cell under the middle of what is held', () => {
    expect(getSortableGridTarget(gridSlots, {x: 50, y: 50})).toBe(0);
    expect(getSortableGridTarget(gridSlots, {x: 160, y: 140})).toBe(4);
  });

  it('lands on the nearest cell when held past the edge of the grid', () => {
    expect(getSortableGridTarget(gridSlots, {x: 500, y: 20})).toBe(2);
    expect(getSortableGridTarget(gridSlots, {x: -80, y: 400})).toBe(3);
  });
});

describe('getSortableGridSlot', () => {
  it('steps the cells in between back towards the place the held one left', () => {
    expect([0, 1, 2, 3, 4].map((idx) => getSortableGridSlot(idx, 1, 3))).toEqual([0, 3, 1, 2, 4]);
  });

  it('steps them forward when it is held over an earlier one', () => {
    expect([0, 1, 2, 3, 4].map((idx) => getSortableGridSlot(idx, 3, 0))).toEqual([1, 2, 3, 0, 4]);
  });

  it('leaves everything where it is while it is held over its own place', () => {
    expect([0, 1, 2].map((idx) => getSortableGridSlot(idx, 1, 1))).toEqual([0, 1, 2]);
  });
});

describe('putInOrder', () => {
  it('puts what the order names first and the rest after, in their own order', () => {
    expect(putInOrder([1, 2, 3, 4, 5], [4, 2])).toEqual([4, 2, 1, 3, 5]);
  });

  it('passes over what it does not hold, and what the order names twice', () => {
    expect(putInOrder([1, 2, 3], [3, 9, 3, 1])).toEqual([3, 1, 2]);
  });

  it('orders objects by a key', () => {
    const items = [{id: 1}, {id: 2}, {id: 3}];
    expect(putInOrder(items, [3, 1], (item) => item.id)).toEqual([items[2], items[0], items[1]]);
  });
});
