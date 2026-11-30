// tweb (Web A 3.3): the parts of css-tree the sanitizer uses — its parser, walker, generator and List — from the
// package's own entry points. `import * as csstree from 'css-tree'` brought the lexer and its syntax data (mdn-data,
// ~120 KB minified) into every bundle that sanitizes CSS, which never matches a value against a grammar. The walker's
// `skip` and `find` are its own (each `createWalker` makes its own `skip` symbol): keep every walk going through this one.

import parse from 'css-tree/parser';
import walk from 'css-tree/walker';
import generate from 'css-tree/generator';

export { List } from 'css-tree/utils';
export type * from 'css-tree';
export { parse, walk, generate };
export const find = walk.find;
