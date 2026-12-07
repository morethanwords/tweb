import {describe, expect, it} from 'vitest';
import {getSortableCellTarget, getSortableGridTarget} from '@helpers/dom/sortable';

// * an album of three: a tall photo at the start, two under one another beside it, 2px apart
const slots = [
  {left: 0, top: 0, width: 200, height: 300},
  {left: 202, top: 0, width: 100, height: 149},
  {left: 202, top: 151, width: 100, height: 149}
];

describe('getSortableCellTarget', () => {
  it('takes the cell the point is in, however far its middle is', () => {
    // * by the large photo's edge, nearer the middle of the small one beside it than its own
    expect(getSortableGridTarget(slots, {x: 190, y: 140})).toBe(1);
    expect(getSortableCellTarget(slots, {x: 190, y: 140})).toBe(0);
    expect(getSortableCellTarget(slots, {x: 250, y: 20})).toBe(1);
    expect(getSortableCellTarget(slots, {x: 300, y: 299})).toBe(2);
  });

  it('takes the nearest cell in a gap between two, or off the side of them all', () => {
    expect(getSortableCellTarget(slots, {x: 250, y: 149.5})).toBe(1);
    expect(getSortableCellTarget(slots, {x: 250, y: 150.5})).toBe(2);
    expect(getSortableCellTarget(slots, {x: 400, y: 280})).toBe(2);
    expect(getSortableCellTarget(slots, {x: -50, y: 20})).toBe(0);
  });

  it('takes only a cell that can be seen, when told which can, and none when none can', () => {
    // * the lower cell scrolled out of sight, below the view's bottom at 150
    const isSeen = (slot: {top: number}) => slot.top < 150;
    expect(getSortableCellTarget(slots, {x: 250, y: 400}, isSeen)).toBe(0);
    expect(getSortableCellTarget(slots, {x: 300, y: 100}, isSeen)).toBe(1);
    expect(getSortableCellTarget(slots, {x: 250, y: 400}, () => false)).toBe(-1);
  });

  it('takes no cell drawn at no size, however near', () => {
    // * the middle cell of a row, its layout given no width: the point in its place goes to the nearest of the others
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
    // * a cell laid over the start of the one before it: the later one is drawn over it
    const overlapping = [
      {left: 0, top: 0, width: 100, height: 100},
      {left: 50, top: 0, width: 150, height: 100}
    ];
    expect(getSortableCellTarget(overlapping, {x: 75, y: 50})).toBe(1);
    expect(getSortableCellTarget(overlapping, {x: 25, y: 50})).toBe(0);
    expect(getSortableCellTarget(overlapping, {x: 75, y: 50}, (slot) => slot.left === 0)).toBe(0);
  });

  it('follows the cells wherever they stand, right to left as well', () => {
    const rtl = slots.map((slot) => ({...slot, left: 302 - slot.left - slot.width}));
    expect(getSortableCellTarget(rtl, {x: 120, y: 140})).toBe(0);
    expect(getSortableCellTarget(rtl, {x: 50, y: 200})).toBe(2);
  });
});
