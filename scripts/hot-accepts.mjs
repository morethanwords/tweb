// Which modules a module takes the hot updates of, itself or by name: what the dev server and the import graph both go by.

import fs from 'node:fs';
import path from 'node:path';

const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'];

/** Resolves a specifier to a file as named from `root`, by the paths of its tsconfig.json; `isKnown` says whether there is one */
export function specifierResolver(root, isKnown) {
  const paths = Object.fromEntries([...fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8').matchAll(/"([^"]+)":\s*\["\.\/([^"]+)"\]/g)]
  .map(([, key, target]) => [key, target]));

  return (from, specifier) => {
    let base;
    if(specifier.startsWith('.')) base = path.join(path.dirname(from), specifier);
    else if(specifier.startsWith('/')) base = specifier.slice(1);
    else {
      for(const [key, target] of Object.entries(paths)) {
        if(key.endsWith('/*') ? specifier.startsWith(key.slice(0, -1)) : specifier === key) {
          base = key.endsWith('/*') ? target.slice(0, -1) + specifier.slice(key.length - 1) : target;
          break;
        }
      }
    }
    if(!base) return;
    base = base.replace(/\?.*$/, '');
    return EXTENSIONS.map((ext) => base + ext).find(isKnown);
  };
}

function walkAst(node, visit) {
  if(!node || typeof node !== 'object') return;
  if(Array.isArray(node)) {
    for(const child of node) walkAst(child, visit);
    return;
  }
  if(typeof node.type === 'string') visit(node);
  for(const key in node) {
    if(key !== 'type' && key !== 'start' && key !== 'end') walkAst(node[key], visit);
  }
}

const isImportMetaHot = (n) => n?.type === 'MemberExpression' && !n.computed && n.property.name === 'hot' &&
  n.object.type === 'MetaProperty' && n.object.meta.name === 'import' && n.object.property.name === 'meta';

/** `import.meta.hot.accept(...)` calls, as Vite's lexer reads them: no argument or a callback accepts the module itself */
export function explicitAccepts(ast) {
  let self = false;
  const deps = [];
  walkAst(ast, (n) => {
    if(n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.property.name !== 'accept' ||
      !isImportMetaHot(n.callee.object)) return;
    const [first] = n.arguments;
    if(first?.type === 'Literal' && typeof first.value === 'string') deps.push(first.value);
    else if(first?.type === 'TemplateLiteral' && !first.expressions.length) deps.push(first.quasis[0].value.cooked);
    else if(first?.type === 'ArrayExpression') deps.push(...first.elements.map((e) => e.value));
    else self = true;
  });
  return {self, deps};
}
