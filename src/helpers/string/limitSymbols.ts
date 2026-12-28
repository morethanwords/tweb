import sliceStart from '@helpers/string/sliceStart';

export default function limitSymbols(str: string, length: number, limitFrom = length + 10) {
  str = str.trim();
  if(str.length > limitFrom) {
    str = sliceStart(str, length)/* .replace(/\s*$/, '') */ + '...';
  }

  return str;
}
