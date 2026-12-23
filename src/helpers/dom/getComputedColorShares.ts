/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export default function getComputedColorShares(computed: string): [number, number, number] | undefined {
  const values = computed.match(/[\d.]+/g);
  if(!values || values.length < 3) return;
  const scale = computed.startsWith('color(') ? 1 : 255;
  return values.slice(0, 3).map((value) => +value / scale) as [number, number, number];
}
