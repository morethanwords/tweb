import type SlicedArray from '@helpers/slicedArray';

/** A sliced array's slices as plain arrays, for an assertion to compare */
export default function sliceValues<T extends number | string>(sliced: SlicedArray<T>) {
  return sliced.slices.map((slice) => [...slice]);
}
