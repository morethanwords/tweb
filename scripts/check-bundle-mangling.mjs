#!/usr/bin/env node
/**
 * Post-build guard for miscompilations only the production bundle can have:
 * 1. the minifier binds an identifier read from a default value (parameter, destructuring or field initializer) to the
 *    wrong symbol, while the function body keeps the right name;
 * 2. a lone surrogate in a folded string constant is re-encoded as U+FFFD, which silently killed every astral emoji in
 *    the worker chunk. A replacement character the source spells itself is not a finding.
 *
 * Usage: node scripts/check-bundle-mangling.mjs [dist]
 */

import fs from 'fs';
import path from 'path';
import {createRequire} from 'module';
import {parseAst} from 'vite';

// the app's own, its types stripped by Node
const escapeRegExp = createRequire(import.meta.url)('../src/helpers/string/escapeRegExp.ts').default;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((char, index) => [char, index]));

function* decodeMappings(mappings) {
  let genLine = 1, srcIdx = 0, srcLine = 0, srcCol = 0, nameIdx = 0;
  for(const lineSegments of mappings.split(';')) {
    let genCol = 0;
    for(const segment of lineSegments ? lineSegments.split(',') : []) {
      if(!segment) continue;
      const fields = [];
      let value = 0, shift = 0;
      for(const char of segment) {
        const digit = B64_INDEX.get(char);
        if(digit === undefined) break;
        value += (digit & 31) << shift;
        if(digit & 32) {
          shift += 5;
          continue;
        }
        fields.push((value & 1) ? -(value >> 1) : (value >> 1));
        value = shift = 0;
      }

      genCol += fields[0];
      if(fields.length > 3) {
        srcIdx += fields[1];
        srcLine += fields[2];
        srcCol += fields[3];
        if(fields.length > 4) nameIdx += fields[4];
        yield {genLine, genCol, srcIdx, srcLine, srcCol, nameIdx: fields.length > 4 ? nameIdx : undefined};
      }
    }

    ++genLine;
  }
}

const IDENTIFIER_CHAR = /[A-Za-z0-9_$]/;

function readIdentifierAt(text, offset) {
  if(!IDENTIFIER_CHAR.test(text[offset] || '')) return;
  if(offset > 0 && text[offset - 1] === '.') return;
  let end = offset;
  while(end < text.length && IDENTIFIER_CHAR.test(text[end])) ++end;
  const token = text.slice(offset, end);
  return /^[0-9]/.test(token) ? undefined : token;
}

function getLineStarts(text) {
  const lineStarts = [0];
  for(let i = 0; i < text.length; ++i) {
    if(text[i] === '\n') lineStarts.push(i + 1);
  }

  return lineStarts;
}

const SKIPPED_KEYS = new Set(['start', 'end', 'loc', 'range', 'parent']);
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function forEachChild(node, callback) {
  for(const key in node) {
    if(SKIPPED_KEYS.has(key)) continue;
    const value = node[key];
    if(Array.isArray(value)) value.forEach(callback);
    else callback(value);
  }
}

function forEachBinding(node, callback, key) {
  if(!node) return;

  switch(node.type) {
    case 'Identifier':
      callback(node, key);
      return;
    case 'AssignmentPattern':
      forEachBinding(node.left, callback, key);
      return;
    case 'RestElement':
      forEachBinding(node.argument, callback);
      return;
    case 'ArrayPattern':
      node.elements.forEach((element) => forEachBinding(element, callback));
      return;
    case 'ObjectPattern':
      for(const property of node.properties) {
        if(property.type === 'RestElement') forEachBinding(property, callback);
        else forEachBinding(property.value, callback, !property.computed && property.key.type === 'Identifier' ? property.key.name : undefined);
      }
      return;
  }
}

function collectOwnNames(fn) {
  const out = new Set();
  const add = (identifier) => out.add(identifier.name);
  if(fn.id) add(fn.id);
  fn.params.forEach((param) => forEachBinding(param, add));
  const visit = (node) => {
    if(!node || typeof node.type !== 'string') return;
    if(node.type === 'VariableDeclarator') forEachBinding(node.id, add);
    else if(node.type === 'FunctionDeclaration' && node.id) add(node.id);
    else if(node.type === 'CatchClause') forEachBinding(node.param, add);
    forEachChild(node, visit);
  };

  visit(fn.body);
  return out;
}

function collectSiblings(patterns) {
  const out = new Map();
  patterns.forEach((pattern) => forEachBinding(pattern, (identifier, key) => out.set(identifier.name, {identifier, key})));
  return out;
}

function collectReferences(node, out, own = new Set()) {
  if(!node || typeof node.type !== 'string') return;

  switch(node.type) {
    case 'Identifier':
      if(!own.has(node.name)) out.push(node);
      return;
    case 'MemberExpression':
      collectReferences(node.object, out, own);
      if(node.computed) collectReferences(node.property, out, own);
      return;
    case 'Property':
      if(node.computed) collectReferences(node.key, out, own);
      collectReferences(node.value, out, own);
      return;
  }

  if(FUNCTION_TYPES.has(node.type)) {
    own = new Set([...own, ...collectOwnNames(node)]);
  }

  forEachChild(node, (child) => collectReferences(child, out, own));
}

const REPLACEMENT_SOURCE = String.raw`(?:\\u(?:fffd|\{fffd\})|\uFFFD)`;
// as a chunk has it: the character itself, or its escape where the build writes ASCII alone (an escaped backslash before `ufffd` is text)
const REPLACEMENT_PRINTED = /\uFFFD|(?<=(?<!\\)(?:\\\\)*)\\u(?:fffd|\{fffd\})/gi;
const STRING_START = String.raw`(?:['"\`]|\})`;
const STRING_END = String.raw`(?:['"\`]|\$\{)`;
const REPLACEMENT_CONSTANT = new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\s*=\s*(['"\`])${REPLACEMENT_SOURCE}\2`, 'gi');

const hasReplacement = (code) => code.search(REPLACEMENT_PRINTED) !== -1;
const unescapeUnicode = (code) => code.replace(/\\u(?:([\da-f]{4})|\{([\da-f]+)\})/gi, (_, unit, point) => String.fromCodePoint(parseInt(unit ?? point, 16)));

function analyze(ast) {
  const reads = [];
  const functions = [];
  const parents = new Map();
  const replacementStrings = [];
  const replacementRegExps = [];
  const stack = [];
  const visit = (node, siblings) => {
    if(!node || typeof node.type !== 'string') return;

    const parts = node.type === 'Literal' ? [[node, node.value]] :
      node.type === 'TemplateLiteral' ? node.quasis.map((quasi) => [quasi, quasi.value.cooked]) :
      [];
    for(const [part, text] of parts) {
      if(typeof(text) === 'string' && text.includes('\uFFFD')) {
        replacementStrings.push({start: part.start, end: part.end, value: text, literalStart: node.start});
      }
    }

    if(node.type === 'Literal' && node.regex && hasReplacement(node.raw)) {
      replacementRegExps.push({start: node.start, end: node.end, raw: node.raw});
    }

    const value = node.type === 'AssignmentPattern' ? node.right :
      node.type === 'PropertyDefinition' ? node.value :
      node.type === 'StaticBlock' ? node :
      undefined;
    if(value) {
      const references = [];
      collectReferences(value, references);
      const scopes = stack.toReversed();
      for(const reference of references) reads.push({reference, holder: node, value, scopes, siblings});
    }

    if(FUNCTION_TYPES.has(node.type)) {
      parents.set(node, stack.at(-1));
      functions.push(node);
      stack.push(node);
      const params = collectSiblings(node.params);
      node.params.forEach((param) => visit(param, params));
      visit(node.body);
      stack.pop();
    } else if(node.type === 'VariableDeclarator') {
      visit(node.id, collectSiblings([node.id]));
      visit(node.init);
    } else {
      forEachChild(node, (child) => visit(child, node.type === 'ClassBody' ? undefined : siblings));
    }
  };

  visit(ast);
  return {reads, functions, parents, replacementStrings, replacementRegExps};
}

const dominant = (counts) => [...counts].sort((a, b) => b[1] - a[1])[0];

function checkChunk(dir, file) {
  const code = fs.readFileSync(path.join(dir, file), 'utf8');
  const map = JSON.parse(fs.readFileSync(path.join(dir, file + '.map'), 'utf8'));
  const lineStarts = getLineStarts(code);
  const {reads, functions, parents, replacementStrings, replacementRegExps} = analyze(parseAst(code));

  const siblingOffsets = new Set();
  for(const {siblings} of reads) siblings?.forEach(({identifier}) => siblingOffsets.add(identifier.start));

  const named = new Map();
  const siblingSegments = new Map();
  const occurrences = new Map();
  for(const segment of decodeMappings(map.mappings)) {
    const offset = lineStarts[segment.genLine - 1] + segment.genCol;
    if(siblingOffsets.has(offset)) siblingSegments.set(offset, segment);
    const name = map.names[segment.nameIdx];
    const source = map.sources[segment.srcIdx];
    if(!name || source === undefined) continue;
    const token = readIdentifierAt(code, offset);
    if(!token || token === name) continue;
    named.set(offset, {source, name, line: segment.srcLine + 1});
    const key = source + '|' + name;
    let list = occurrences.get(key);
    if(!list) occurrences.set(key, list = []);
    list.push({offset, token});
  }

  const sourceLineStarts = new Map();
  const sourcePosition = (segment) => {
    const content = segment && map.sourcesContent?.[segment.srcIdx];
    if(!content) return;
    let starts = sourceLineStarts.get(segment.srcIdx);
    if(!starts) sourceLineStarts.set(segment.srcIdx, starts = getLineStarts(content));
    return {content, offset: starts[segment.srcLine] + segment.srcCol};
  };

  const sourceNameAt = (offset) => {
    if(named.has(offset)) return named.get(offset).name;
    const position = sourcePosition(siblingSegments.get(offset));
    return position && readIdentifierAt(position.content, position.offset);
  };

  const functionAt = (offset) => {
    let low = 0, high = functions.length - 1, found;
    while(low <= high) {
      const mid = (low + high) >> 1;
      if(functions[mid].start <= offset) {
        found = functions[mid];
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    while(found && offset >= found.end) found = parents.get(found);
    return found;
  };

  const ownNames = new Map();
  const isShadowed = (offset, token, scope) => {
    for(let fn = functionAt(offset); fn && fn !== scope; fn = parents.get(fn)) {
      let names = ownNames.get(fn);
      if(!names) ownNames.set(fn, names = collectOwnNames(fn));
      if(names.has(token)) return true;
    }

    return false;
  };

  const spellingsWithin = (key, range, value, exact) => {
    const counts = new Map();
    for(const {offset, token} of occurrences.get(key)) {
      if(offset < range.start || offset >= range.end || (offset >= value.start && offset < value.end)) continue;
      if(exact && isShadowed(offset, token, range)) continue;
      counts.set(token, (counts.get(token) || 0) + 1);
    }

    return counts;
  };

  const spellingAround = (key, reference, value, scopes) => {
    for(const scope of scopes) {
      const counts = spellingsWithin(key, scope, value);
      if(!counts.size) continue;
      if(dominant(counts)[0] === reference.name) return dominant(counts);
      // A nested function can bind the same source name independently, so exclude its bindings before reporting a mismatch.
      const exact = spellingsWithin(key, scope, value, true);
      if(exact.size) return dominant(exact);
    }
  };

  const disagreement = ({reference, holder, value, scopes, siblings}, mapped) => {
    const key = mapped.source + '|' + mapped.name;
    const [innermost, ...outer] = scopes;

    const inFunction = innermost && spellingAround(key, reference, value, [innermost]);
    if(inFunction) {
      return inFunction[0] !== reference.name ? `'${inFunction[0]}' ${inFunction[1]} time(s) in the same function` : undefined;
    }

    const sibling = siblings?.get(reference.name);
    if(sibling) {
      const bound = sourceNameAt(sibling.identifier.start) ?? sibling.key;
      if(bound !== undefined ? bound === mapped.name : sibling.identifier.start < holder.start) return;
      return bound !== undefined ? `'${reference.name}' is bound next to it as '${bound}'` : `'${reference.name}' is bound only after it`;
    }

    const around = spellingAround(key, reference, value, outer);
    if(around) {
      return around[0] !== reference.name ? `'${around[0]}' ${around[1]} time(s) in an enclosing function` : undefined;
    }

    const [chunkWide, count] = dominant(spellingsWithin(key, {start: 0, end: code.length}, value)) ?? [];
    return chunkWide !== undefined && chunkWide !== reference.name && count >= 5 ? `'${chunkWide}' in ${count} other places` : undefined;
  };

  const offenders = [];
  for(const read of reads) {
    const mapped = named.get(read.reference.start);
    if(!mapped || mapped.name === read.reference.name) continue;

    const where = disagreement(read, mapped);
    if(!where) continue;

    offenders.push(
      `${file}: '${mapped.name}' (${mapped.source}:${mapped.line}) is '${read.reference.name}' in a default ` +
      `value but ${where} — resolve the default in the body instead`
    );
  }

  const replacementConstants = new Set();
  for(const content of map.sourcesContent ?? []) {
    for(const match of (content ?? '').matchAll(REPLACEMENT_CONSTANT)) {
      replacementConstants.add(match[1]);
    }
  }
  const usesReplacementConstant = replacementConstants.size ?
    new RegExp(`(?<![\\w$])(?:${[...replacementConstants].map(escapeRegExp).join('|')})(?![\\w$])`) :
    undefined;

  const segments = [...decodeMappings(map.mappings)].map((segment) => ({...segment, offset: lineStarts[segment.genLine - 1] + segment.genCol}));
  const segmentAt = (offset, exact) => {
    let segment;
    for(const candidate of segments) {
      if(candidate.offset > offset) break;
      segment = candidate;
    }

    return !exact || segment?.offset === offset ? segment : undefined;
  };

  const sourceAround = (offset) => {
    const segment = segmentAt(offset);
    const content = segment && map.sourcesContent?.[segment.srcIdx];
    return content ? content.split('\n').slice(Math.max(0, segment.srcLine - 1), segment.srcLine + 2).join('\n') : '';
  };

  const stringSource = (string) => {
    const position = sourcePosition(segmentAt(string.literalStart, true));
    if(!position) return {};
    const {content, offset} = position;
    const quote = content[offset];
    if(!['\'', '"', '`'].includes(quote)) {
      // An inlined replacement-character constant maps to the line that uses it, so there may be no source literal here.
      const end = content.indexOf('\n', offset);
      return {line: content.slice(content.lastIndexOf('\n', offset) + 1, end === -1 ? undefined : end)};
    }

    for(let i = offset + 1; i < content.length; ++i) {
      if(content[i] === '\\') ++i;
      else if(content[i] === quote) return {literal: content.slice(offset, i + 1)};
    }

    return {};
  };

  const authoredInString = (string, index) => {
    const {literal, line} = stringSource(string);
    if(line !== undefined) return string.value === '\uFFFD' && !!usesReplacementConstant?.test(line);
    if(!literal) return false;
    const neighbours = (text) => [...text].map((char) => char === '\uFFFD' ? REPLACEMENT_SOURCE : escapeRegExp(char)).join('');
    const pattern = (index < 3 ? STRING_START : '') + neighbours(string.value.slice(Math.max(0, index - 3), index)) +
      REPLACEMENT_SOURCE + neighbours(string.value.slice(index + 1, index + 4)) + (index + 4 > string.value.length ? STRING_END : '');
    return new RegExp(pattern, 'i').test(literal);
  };

  let replacementCharacters = 0;
  for(const match of code.matchAll(REPLACEMENT_PRINTED)) {
    const string = replacementStrings.find(({start, end}) => start <= match.index && match.index < end);
    if(!string) {
      const regExp = replacementRegExps.find(({start, end}) => start <= match.index && match.index < end);
      const position = regExp && sourcePosition(segmentAt(regExp.start, true));
      const authored = regExp ? !!position &&
          unescapeUnicode(position.content.slice(position.offset, position.offset + regExp.raw.length * 2)).startsWith(unescapeUnicode(regExp.raw)) :
        new RegExp(REPLACEMENT_SOURCE, 'i').test(sourceAround(match.index));
      if(!authored) ++replacementCharacters;
      continue;
    }

    // Every U+FFFD of the string is printed in one of these spellings, so their order in the emitted span matches the decoded string.
    const index = [...string.value.matchAll(/\uFFFD/g)][[...code.slice(string.start, match.index).matchAll(REPLACEMENT_PRINTED)].length]?.index;
    if(index === undefined || !authoredInString(string, index)) ++replacementCharacters;
  }
  if(replacementCharacters) {
    offenders.push(
      `${file}: ${replacementCharacters} U+FFFD — a string literal lost content, most likely a lone ` +
      'surrogate re-encoded as UTF-8; keep the literal pure ASCII'
    );
  }

  return offenders;
}

const dir = process.argv[2] || 'dist';
const files = fs.readdirSync(dir)
.filter((file) => file.endsWith('.js') && fs.existsSync(path.join(dir, file + '.map')));

const offenders = files.flatMap((file) => checkChunk(dir, file));
if(offenders.length) {
  console.error(
    `\nThe production bundle is miscompiled in ${offenders.length} place(s):\n` +
    offenders.map((offender) => '  ' + offender).join('\n') + '\n'
  );
  process.exit(1);
}

console.log(`checked ${files.length} chunks, no miscompiled defaults and no lost string literals`);
