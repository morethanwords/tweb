import limitSymbols from '@helpers/string/limitSymbols';

/** `length` counts the ending in */
export default function fitSymbols(str: string, length: number) {
  const fitting = length - '...'.length;
  return limitSymbols(str, fitting, fitting);
}
