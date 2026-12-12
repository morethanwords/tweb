import type SlicedArray from '@helpers/slicedArray';

export default function sliceValues<T extends number | string>(sliced: SlicedArray<T>) {
  return sliced.slices.map((slice) => [...slice]);
}
