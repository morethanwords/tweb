import {Accessor, createSelector} from 'solid-js';
import clamp from '@helpers/number/clamp';

/** A native range over discrete steps (`min=0`, `max=count - 1`, `step=1`): the step an input event's value means */
export function getStepIndex(value: number, count: number) {
  return Math.round(clamp(value, 0, count - 1));
}

/** What a drawn row of steps marks: the steps up to the current one, and the current one alone */
export function createStepMarks(stepIndex: Accessor<number>) {
  return {
    isActive: createSelector(stepIndex, (a: number, b: number) => a <= b),
    isSelected: createSelector(stepIndex, (a: number, b: number) => a === b)
  };
}
