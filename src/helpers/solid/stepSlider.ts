import {Accessor, createSelector} from 'solid-js';
import clamp from '@helpers/number/clamp';

export function getStepIndex(value: number, count: number) {
  return Math.round(clamp(value, 0, count - 1));
}

export function createStepMarks(stepIndex: Accessor<number>) {
  return {
    isActive: createSelector(stepIndex, (a: number, b: number) => a <= b),
    isSelected: createSelector(stepIndex, (a: number, b: number) => a === b)
  };
}
