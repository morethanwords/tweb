/**
 * Dev only (called by scripts/hot-reload-plugin.mjs): rewrites an app module as served so that a hot update keeps what
 * live code holds of its previous evaluation. Every edit stays on its line and the calls go at the end, so the source
 * map of the code it gets still holds.
 */
import {parseSync} from 'vite';
import MagicString from 'magic-string';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';

const REGISTRY = '/src/helpers/hotRegistry.ts';
const HOT_MODULE = '/src/helpers/hotModule.ts';
// solid-refresh's runtime id: the dev server puts src/helpers/hotRefresh.ts in its place
export const REFRESH = '/@solid-refresh';
const FN = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration']);
const TS_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion',
  'TSInstantiationExpression', 'ParenthesizedExpression']);
const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set',
  'add', 'delete', 'clear']);
const TYPE_KEYS = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters',
  'superTypeArguments', 'implements', 'decorators']);

const unwrap = (node) => {
  while(node && TS_WRAPPERS.has(node.type)) node = node.expression;
  return node;
};

function walk(node, enter, parent, key) {
  if(!node || typeof(node.type) !== 'string') return;
  if(enter(node, parent, key) === false) return;
  for(const k in node) {
    if(k === 'parent' || TYPE_KEYS.has(k)) continue;
    const value = node[k];
    if(Array.isArray(value)) {
      for(const child of value) if(child && typeof(child.type) === 'string') walk(child, enter, node, k);
    } else if(value && typeof(value.type) === 'string') {
      walk(value, enter, node, k);
    }
  }
}

const commentsOf = new WeakMap();

function parse(code, lang) {
  const {program, comments, errors} = parseSync('module.' + lang, code);
  if(errors.length) throw new Error(errors[0].message);
  commentsOf.set(program, comments);
  return program;
}

const hash = (text) => createHash('sha1').update(text.replace(/\s+/g, ' ')).digest('base64url').slice(0, 16);

/**
 * The code as it is compared, every offset as it was: an edit of a comment or a line break is no edit. Its comments are
 * blanked, and white space that means something (in a string, a template, a regular expression, a line of JSX text) is
 * marked, for `hash` to fold the rest
 */
function comparable(code, ast) {
  const parts = commentsOf.get(ast).map(({start, end}) => ({start, end, text: ' '.repeat(end - start)}));
  const mark = (text) => text.replace(/\s/g, (space) => String.fromCharCode(0xe000 + space.charCodeAt(0) % 0x100));
  walk(ast, (n) => {
    if(n.type !== 'JSXText' && n.type !== 'TemplateElement' && (n.type !== 'Literal' || (typeof n.value !== 'string' && !n.regex))) return;
    const text = code.slice(n.start, n.end);
    const marked = n.type === 'JSXText' ? text.replace(/[^\S\n]+(?!\s*\n)/g, (spaces, at) => /\n\s*$/.test(text.slice(0, at)) ? spaces : mark(spaces)) : mark(text);
    if(marked !== text) parts.push({start: n.start, end: n.end, text: marked});
  });
  parts.sort((a, b) => a.start - b.start);
  let out = '', from = 0;
  for(const {start, end, text} of parts) {
    if(start < from) continue;
    out += code.slice(from, start) + text;
    from = end;
  }
  return out + code.slice(from);
}
const hashOf = (own, texts) => hash(own + '\n' + [...texts].sort(([a], [b]) => a < b ? -1 : 1).map(([name, text]) => name + ':' + text).join('\n'));

function patternNames(node, out = []) {
  node = unwrap(node);
  if(!node) return out;
  switch(node.type) {
    case 'Identifier': out.push(node.name); break;
    case 'ObjectPattern': node.properties.forEach((p) => patternNames(p.type === 'RestElement' ? p.argument : p.value, out)); break;
    case 'ArrayPattern': node.elements.forEach((e) => e && patternNames(e, out)); break;
    case 'RestElement': patternNames(node.argument, out); break;
    case 'AssignmentPattern': patternNames(node.left, out); break;
  }
  return out;
}

function isReference(node, parent, key) {
  if(!parent) return true;
  switch(parent.type) {
    case 'MemberExpression': return key !== 'property' || parent.computed;
    case 'Property': return key === 'value' || parent.computed;
    case 'MethodDefinition':
    case 'PropertyDefinition':
    case 'AccessorProperty': return key !== 'key' || parent.computed;
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement': return false;
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportSpecifier': return false;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ClassDeclaration':
    case 'ClassExpression': return key !== 'id';
  }
  return true;
}

/** The top-level names a node reads (shadowing ignored: a name too many only adds to what is compared) */
function referencedNames(node, names, out = new Set()) {
  walk(node, (n, parent, key) => {
    if((n.type === 'Identifier' || n.type === 'JSXIdentifier') && names.has(n.name) && isReference(n, parent, key)) out.add(n.name);
  });
  return out;
}

// a function handed to one of these has run by the time the call returns, as one called where it is written
const RUNS_AT_ONCE = /^(createRoot|createMemo|untrack|batch|map|flatMap|filter|forEach|reduce|some|every|find|findIndex|sort|from|linearEasing)$/;
const runByCall = (call) => {
  const callee = unwrap(call.callee);
  return [callee, ...(RUNS_AT_ONCE.test(callee.type === 'MemberExpression' ? callee.property.name : callee.name) ? call.arguments.map(unwrap) : [])];
};

/** Of those, what is read as the node runs, not by a function it only makes; each with whether it is called */
function immediateNames(node, names) {
  const out = new Map();
  const run = new Set([node]);
  walk(node, (n, parent, key) => {
    if(n.type === 'CallExpression') runByCall(n).forEach((each) => run.add(each));
    if(FN.has(n.type) && !run.has(n)) return false;
    if((n.type !== 'Identifier' && n.type !== 'JSXIdentifier') || !names.has(n.name) || !isReference(n, parent, key)) return;
    // what a call is handed it may well have called: `linearEasing(ease)`
    out.set(n.name, out.get(n.name) || key === 'callee' || (key === 'arguments' && parent.type === 'CallExpression'));
  });
  return out;
}

function isCode(node) {
  node = unwrap(node);
  if(!node) return true;
  switch(node.type) {
    case 'Literal': return true;
    case 'TemplateLiteral': return node.expressions.every(isCode);
    case 'ArrayExpression': return node.elements.every((e) => !e || (e.type !== 'SpreadElement' && isCode(e)));
    case 'ObjectExpression': return node.properties.every((p) => p.type === 'Property' && !p.computed && isCode(p.value));
    case 'UnaryExpression': return node.operator !== 'delete' && isCode(node.argument);
    case 'BinaryExpression':
    case 'LogicalExpression': return isCode(node.left) && isCode(node.right);
    case 'ConditionalExpression': return isCode(node.test) && isCode(node.consequent) && isCode(node.alternate);
    case 'ArrowFunctionExpression':
    case 'FunctionExpression': return true;
    case 'Identifier': return node.name === 'undefined';
    default: return false;
  }
}

function isAlias(node) {
  node = unwrap(node);
  while(node?.type === 'MemberExpression') {
    if(node.computed && unwrap(node.property).type !== 'Literal') return false;
    node = unwrap(node.object);
  }
  return node?.type === 'Identifier' && node.name !== 'undefined';
}

const isEmptyContainer = (node) => {
  node = unwrap(node);
  return (node.type === 'ArrayExpression' && !node.elements.length) || (node.type === 'ObjectExpression' && !node.properties.length);
};

function containsAwait(node) {
  let found = false;
  walk(node, (n) => {
    if(found || FN.has(n.type)) return false;
    if(n.type === 'AwaitExpression' || n.type === 'YieldExpression') found = true;
  });
  return found;
}

function rootName(node) {
  node = unwrap(node);
  while(node && (node.type === 'MemberExpression' || TS_WRAPPERS.has(node.type))) node = unwrap(node.object ?? node.expression);
  return node?.type === 'Identifier' ? node.name : undefined;
}

function mutatedNames(ast) {
  const out = new Set();
  walk(ast, (n) => {
    if(n.type === 'AssignmentExpression' && unwrap(n.left).type === 'MemberExpression') out.add(rootName(n.left));
    else if(n.type === 'UpdateExpression' && unwrap(n.argument).type === 'MemberExpression') out.add(rootName(n.argument));
    else if(n.type === 'UnaryExpression' && n.operator === 'delete') out.add(rootName(n.argument));
    else if(n.type === 'CallExpression') {
      const callee = unwrap(n.callee);
      if(callee.type === 'MemberExpression' && !callee.computed && MUTATORS.has(callee.property.name)) out.add(rootName(callee.object));
      else out.add(rootName(changedArgument(n)));
    }
  });
  out.delete(undefined);
  return out;
}

function changedArgument(call) {
  const callee = unwrap(call.callee);
  if(callee.type !== 'MemberExpression' || callee.computed || unwrap(callee.object).type !== 'Identifier') return;
  const changes = {
    Object: /^(assign|defineProperty|defineProperties|setPrototypeOf)$/,
    Reflect: /^(set|defineProperty|deleteProperty|setPrototypeOf)$/
  }[unwrap(callee.object).name];
  return changes?.test(callee.property.name) ? call.arguments[0] : undefined;
}

const slice = (source, node) => source.slice(node.start, node.end);

// the name the served code gives a default export that is a function with none (`export default function() {}`)
const ANONYMOUS_DEFAULT = '__hotDefault';

// defineSolidElement swaps the component into the element class it registered first (swapComponentFromHMR)
const SELF_UPDATING = /(^|\/)solidjs\/defineSolidElement(\.tsx?)?$/;

const STABLE_KINDS = new Set(['state', 'let', 'class', 'component', 'namespace', 'functions']);

function analyzeSource(source, lang) {
  const ast = parse(source, lang);
  const bindings = new Map();
  const exportedLocals = new Set();
  const set = (name, info) => bindings.set(name, info);
  for(const statement of ast.body) {
    if(statement.type === 'ImportDeclaration') {
      if(statement.importKind === 'type') continue;
      for(const specifier of statement.specifiers) {
        if(specifier.importKind === 'type') continue;
        const imported = specifier.type === 'ImportSpecifier' ? specifier.imported.name ?? specifier.imported.value : specifier.type;
        set(specifier.local.name, {kind: 'import', source: statement.source.value, imported});
      }
      continue;
    }

    let declaration = statement;
    if(statement.type === 'ExportNamedDeclaration') {
      if(statement.exportKind === 'type') continue;
      if(!statement.declaration) {
        if(!statement.source) statement.specifiers.forEach((s) => s.exportKind !== 'type' && exportedLocals.add(s.local.name));
        continue;
      }
      declaration = statement.declaration;
      patternNamesOfDeclaration(declaration).forEach((name) => exportedLocals.add(name));
    } else if(statement.type === 'ExportDefaultDeclaration') {
      declaration = statement.declaration;
      if(declaration.type === 'Identifier') {
        exportedLocals.add(declaration.name);
        continue;
      }
      if(declaration.id) exportedLocals.add(declaration.id.name);
      else if(FN.has(declaration.type)) {
        set(ANONYMOUS_DEFAULT, {kind: 'fn', node: declaration});
        exportedLocals.add(ANONYMOUS_DEFAULT);
        continue;
      } else if(!FN.has(declaration.type) && !/Class/.test(declaration.type) && !isCode(declaration) && !containsAwait(declaration)) {
        set('default', {kind: 'state', node: declaration, init: declaration, isDefault: true});
        continue;
      }
    }

    if(declaration.declare) continue;
    switch(declaration.type) {
      case 'FunctionDeclaration':
        if(declaration.id) set(declaration.id.name, {kind: 'fn', node: declaration});
        break;
      case 'ClassDeclaration':
        if(declaration.id) set(declaration.id.name, {kind: 'class', node: declaration});
        break;
      case 'TSEnumDeclaration':
        set(declaration.id.name, {kind: 'table', node: declaration});
        break;
      case 'TSModuleDeclaration':
        if(declaration.id?.type === 'Identifier' && declaration.body?.type === 'TSModuleBlock' && namespaceHoldsState(declaration.body)) {
          set(declaration.id.name, {kind: 'namespace', node: declaration});
        } else if(declaration.id?.type === 'Identifier' && !bindings.has(declaration.id.name) && namespaceHoldsCode(declaration.body)) {
          set(declaration.id.name, {kind: 'functions', node: declaration});
        }
        break;
      case 'VariableDeclaration':
        for(const declarator of declaration.declarations) {
          const names = patternNames(declarator.id);
          const init = unwrap(declarator.init);
          let kind;
          if(declaration.kind !== 'const') kind = 'let';
          else if(!init) kind = 'table';
          else if(FN.has(init.type)) kind = 'fn';
          else if(init.type === 'ClassExpression') kind = 'class';
          else if(containsAwait(init)) kind = 'table';
          else if(isCode(init) && !isEmptyContainer(init)) kind = 'table';
          else if(isAlias(init)) kind = 'alias';
          else if(/import\.meta\.hot\??\.data/.test(slice(source, init))) kind = 'table';
          else if(init.type === 'CallExpression' && unwrap(init.callee).type === 'Identifier' &&
            SELF_UPDATING.test(bindings.get(unwrap(init.callee).name)?.source ?? '')) kind = 'table';
          else kind = 'state';
          for(const name of names) set(name, {kind, node: kind === 'class' ? init : declarator, init: declarator.init, names, declarator});
        }
        break;
    }
  }

  for(let name of mutatedNames(ast)) {
    for(let hops = 0; bindings.get(name)?.kind === 'alias' && hops < 10; ++hops) name = rootName(bindings.get(name).init);
    const info = bindings.get(name);
    if(info?.kind === 'table' && info.declarator) for(const each of info.names) bindings.get(each).kind = 'state';
  }

  const selfAccepting = /import\.meta\.hot\.accept\(\s*(\)|\(|function\b|async\b|[\w$]+\s*=>)/.test(source);
  return {ast, bindings, exportedLocals, selfAccepting};
}

function namespaceHoldsState(block) {
  return block.body.some((statement) => {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if(declaration?.type !== 'VariableDeclaration' || declaration.declare) return false;
    return declaration.kind !== 'const' || declaration.declarations.some((d) => d.init && !FN.has(unwrap(d.init).type) && (!isCode(d.init) || isEmptyContainer(d.init)));
  });
}

// one of types alone is no value, one beside a class of the same name goes by the class
const namespaceHoldsCode = (block) => block?.type === 'TSModuleBlock' &&
  block.body.some((statement) => /^(Function|Variable)Declaration$/.test((statement.declaration ?? statement).type));

const WRAPPABLE = new Set(['ExpressionStatement', 'IfStatement', 'ForStatement', 'ForOfStatement', 'ForInStatement',
  'WhileStatement', 'DoWhileStatement', 'BlockStatement', 'TryStatement', 'SwitchStatement']);

function wrappable(statement) {
  let ok = true;
  walk(statement, (n) => {
    if(!ok || (n !== statement && FN.has(n.type) && n.type !== 'FunctionDeclaration')) return false;
    if(n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration' || (n.type === 'VariableDeclaration' && n.kind === 'var') ||
      n.type === 'AwaitExpression' || (n.type === 'ForOfStatement' && n.await)) ok = false;
  });
  return ok;
}

function actsOn(expression, names) {
  let found = false;
  walk(expression, (n) => {
    if(found || (n !== expression && FN.has(n.type))) return false;
    if(n.type === 'CallExpression' || n.type === 'NewExpression') {
      const callee = unwrap(n.callee);
      if(callee.type === 'MemberExpression' && names.has(rootName(callee.object))) found = true;
      else if(n.type === 'CallExpression' && names.has(rootName(changedArgument(n)))) found = true;
    } else if(n.type === 'AssignmentExpression') {
      if(names.has(rootName(n.left))) found = true;
    } else if(n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && n.operator === 'delete')) {
      if(names.has(rootName(n.argument))) found = true;
    }
  });
  return found;
}

function patternNamesOfDeclaration(declaration) {
  if(declaration.type === 'VariableDeclaration') return declaration.declarations.flatMap((d) => patternNames(d.id));
  return declaration.id ? [declaration.id.name] : [];
}

/**
 * What `roots` are made of: the text of the module's own code they reach, and the names of what comes from elsewhere.
 * With `calls`, only those run now: a function merely kept for later is not made of anything, since the previous
 * evaluation's passes its calls on to the latest (`forwards`). `later` are those, of the module's own: a closure that calls one may
 * have run by now, to render a popup's content for one.
 */
function madeWith(roots, analysis, source, calls) {
  const {bindings, forwards} = analysis;
  const names = new Set(bindings.keys());
  const texts = new Map();
  const deps = new Set();
  const called = new Map();
  const later = new Set();
  const seen = new Set();
  const queue = [...roots].map((name) => ({name, runs: !calls || calls.has(name), isCalled: !!calls?.get?.(name)}));
  while(queue.length) {
    const {name, runs, isCalled} = queue.shift();
    const id = name + ':' + runs + ':' + isCalled;
    if(seen.has(id)) continue;
    seen.add(id);
    const info = bindings.get(name);
    if(!info) continue;
    if(info.kind === 'alias' && STABLE_KINDS.has(bindings.get(rootName(info.init))?.kind)) continue;
    const follow = (node) => {
      const now = immediateNames(node, names);
      referencedNames(node, names).forEach((ref) => queue.push({name: ref, runs: runs && (info.kind === 'table' || now.has(ref)), isCalled: runs && !!now.get(ref)}));
    };
    if(info.kind === 'import' || info.kind === 'table' || info.kind === 'alias') {
      deps.add(name);
      if(runs) called.set(name, called.get(name) || isCalled);
      if(info.kind === 'table' && info.node) {
        texts.set(name, slice(source, info.node));
        follow(info.node);
      }
    } else if(info.kind === 'fn') {
      if(!runs && forwards.has(name)) {
        later.add(name);
        continue;
      }
      texts.set(name, slice(source, info.node));
      follow(FN.has(info.node.type) ? info.node : unwrap(info.node.init));
    } else if(info.kind === 'class' || info.kind === 'functions') {
      deps.add(name);
    } else if(info.kind === 'component') {
      // it runs again by itself, but for a function only named like one
      later.add(name);
    }
  }
  return {texts, deps: [...deps].sort(), called, later: [...later].filter((name) => !texts.has(name))};
}

/** The names a class holds as values or builds instances with: not what a method only calls (it is patched) nor what a closure made in a method reads (stated limit) */
function classHeldNames(classNode, names, ownClasses) {
  const out = new Set();
  const calls = new Set();
  const inConstructor = constructionCalls(classNode);
  if(classNode.superClass) referencedNames(classNode.superClass, names).forEach((name) => !ownClasses.has(name) && out.add(name));
  for(const member of classNode.body.body) {
    if(member.type === 'MethodDefinition' && member.kind !== 'constructor') {
      const body = member.value;
      walk(body, (n, parent, key) => {
        if(n !== body && FN.has(n.type)) return false;
        if(n.type !== 'Identifier' || !names.has(n.name) || !isReference(n, parent, key)) return;
        const escapes = parent && (
          ((parent.type === 'CallExpression' || parent.type === 'NewExpression') && key === 'arguments') ||
          (parent.type === 'AssignmentExpression' && key === 'right') ||
          (parent.type === 'Property' && key === 'value') ||
          parent.type === 'ReturnStatement' || parent.type === 'ArrayExpression' ||
          (parent.type === 'VariableDeclarator' && key === 'init') ||
          parent.type === 'ConditionalExpression' || parent.type === 'LogicalExpression'
        );
        if(escapes) out.add(n.name);
      });
      walk(body, (n) => {
        if(n !== body && FN.has(n.type)) return false;
        if(n.type !== 'AssignmentExpression' || unwrap(n.left).type !== 'MemberExpression' || unwrap(unwrap(n.left).object).type !== 'ThisExpression') return;
        const value = unwrap(n.right);
        if(value?.type !== 'CallExpression') return;
        const factory = rootName(value.callee);
        if(names.has(factory)) out.add(factory), calls.add(factory);
      });
    } else if(member.type !== 'MethodDefinition' || member.kind === 'constructor') {
      const made = member.type === 'MethodDefinition' ? member.value : (member.value ?? member);
      referencedNames(made, names, out);
      // a handler in a field is kept for later, unless the constructor calls it
      const isKept = member.type !== 'MethodDefinition' && member.value && FN.has(unwrap(member.value).type) && !inConstructor.includes(member.key.name);
      if(!isKept) immediateNames(made, names).forEach((_isCalled, name) => calls.add(name));
    }
  }
  return {held: out, calls};
}

function classMarkup(classNode, templates) {
  const out = {};
  const add = (key, node) => {
    const used = new Set();
    walk(node, (n) => {
      if(n.type === 'Identifier' && templates.has(n.name)) used.add(n.name);
    });
    if(used.size) out[key] = [out[key], ...[...used].sort().map((name) => templates.get(name))].filter(Boolean).join('\n');
  };
  for(const member of classNode.body.body) {
    if(member.static || member.computed) continue;
    if(member.type === 'MethodDefinition' && member.kind !== 'constructor') add(member.key.name ?? String(member.key.value), member.value);
    else if(member.type === 'MethodDefinition' || member.type === 'PropertyDefinition') add('', member);
  }
  return Object.fromEntries(Object.entries(out).map(([key, text]) => [key, hash(text)]));
}

// Edits to methods called during construction require a reload because existing instances already ran them.
function constructionCalls(classNode) {
  const out = new Set();
  const visit = (root) => walk(root, (n) => {
    if(n !== root && FN.has(n.type)) return false;
    if(n.type !== 'CallExpression') return;
    const callee = unwrap(n.callee);
    if(callee.type === 'MemberExpression' && !callee.computed && unwrap(callee.object).type === 'ThisExpression') out.add(callee.property.name);
  });
  for(const member of classNode.body.body) {
    if(member.type === 'MethodDefinition' && member.kind === 'constructor') visit(member.value.body);
    else if(member.type === 'PropertyDefinition' && !member.static && member.value && !FN.has(unwrap(member.value).type)) visit(member.value);
  }
  return [...out];
}

function staticStateFields(classNode) {
  return classNode.body.body.filter((member) => member.type === 'PropertyDefinition' && member.static && !member.computed &&
    member.value && !isCode(member.value) && !containsAwait(member.value)).map((member) => ({name: member.key.name, init: member.value}));
}

function servedStaticInits(served, className) {
  const out = new Map();
  const isTarget = (node) => {
    node = unwrap(node);
    return node.type === 'ThisExpression' || (node.type === 'Identifier' && node.name === className);
  };
  const fromAssignment = (expression) => {
    if(expression?.type !== 'AssignmentExpression' || expression.operator !== '=') return;
    const left = unwrap(expression.left);
    if(left.type === 'MemberExpression' && !left.computed && isTarget(left.object)) out.set(left.property.name, expression.right);
  };
  for(const statement of served.ast.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' ? statement.declaration : statement;
    let classNode;
    if(declaration?.type === 'ClassDeclaration' && declaration.id?.name === className) classNode = declaration;
    else if(declaration?.type === 'VariableDeclaration') {
      const declarator = declaration.declarations.find((d) => d.id.type === 'Identifier' && d.id.name === className && unwrap(d.init)?.type === 'ClassExpression');
      if(declarator) classNode = unwrap(declarator.init);
    } else if(statement.type === 'ExpressionStatement' && unwrap(statement.expression.left?.object)?.name === className) {
      fromAssignment(statement.expression);
    }
    if(!classNode) continue;
    for(const member of classNode.body.body) {
      if(member.type === 'PropertyDefinition' && member.static && !member.computed && member.value) out.set(member.key.name, member.value);
      else if(member.type === 'StaticBlock') member.body.forEach((inner) => inner.type === 'ExpressionStatement' && fromAssignment(inner.expression));
    }
  }
  return out;
}

function analyzeServed(code) {
  const ast = parse(code, 'js');
  const names = new Set();
  const declarators = new Map();
  const defaults = [];
  const reexports = [];
  const exportEntries = [];
  const classes = new Map();
  const templates = new Map();
  const nameOf = (node) => node.type === 'Literal' ? node.value : node.name;
  for(const statement of ast.body) {
    if((statement.type === 'ExportNamedDeclaration' && statement.source && statement.exportKind !== 'type') || statement.type === 'ExportAllDeclaration') {
      reexports.push(statement);
      continue;
    }

    if(statement.type === 'ExportNamedDeclaration' && !statement.declaration && statement.exportKind !== 'type') {
      for(const specifier of statement.specifiers) {
        if(specifier.exportKind !== 'type') exportEntries.push({exported: nameOf(specifier.exported), local: specifier.local.name});
      }
    } else if(statement.type === 'ExportNamedDeclaration' && statement.declaration) {
      patternNamesOfDeclaration(statement.declaration).forEach((name) => exportEntries.push({exported: name, local: name}));
    } else if(statement.type === 'ExportDefaultDeclaration') {
      const local = statement.declaration.type === 'Identifier' ? statement.declaration.name : statement.declaration.id?.name;
      if(local) exportEntries.push({exported: 'default', local});
    }

    let declaration = statement;
    if(statement.type === 'ImportDeclaration') {
      statement.specifiers.forEach((s) => names.add(s.local.name));
      continue;
    }
    if(statement.type === 'ExportNamedDeclaration' && statement.declaration) declaration = statement.declaration;
    if(statement.type === 'ExportDefaultDeclaration') {
      declaration = statement.declaration;
      if(!declaration.id && !FN.has(declaration.type) && !/Class/.test(declaration.type)) defaults.push(declaration);
    }
    if(declaration.type === 'VariableDeclaration') {
      for(const declarator of declaration.declarations) {
        for(const name of patternNames(declarator.id)) {
          names.add(name);
          declarators.set(name, {declarator, kind: declaration.kind});
        }
        const init = declarator.init && unwrap(declarator.init);
        if(declarator.id.type !== 'Identifier' || !init) continue;
        if(init.type === 'ClassExpression') classes.set(declarator.id.name, init);
        else if(/^_tmpl\$\d*$/.test(declarator.id.name)) templates.set(declarator.id.name, code.slice(init.start, init.end));
      }
    } else if((declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') && declaration.id) {
      names.add(declaration.id.name);
      if(declaration.type === 'ClassDeclaration') classes.set(declaration.id.name, declaration);
    }
  }
  return {ast, names, declarators, defaults, reexports, exportEntries, classes, templates, edits: []};
}

/**
 * What the registry compares the evaluations of a class by. Not by the text of its functions: a bundle prints an import
 * as `cancelEvent(e)` and the patch of a hot update as `(0, import_cancelEvent.default)(e)`.
 */
function classCode(code, node, staticInits) {
  const hashNodes = (nodes) => hash(nodes.map((each) => slice(code, each)).join('\n')).slice(0, 10);
  const isPart = (member) => member.type !== 'MethodDefinition' || member.kind === 'constructor';
  const held = new Set();
  let isPrivate = false;
  // called, or only asked whether it is there
  const called = new Set();
  const isAsked = (n) => {
    called.add(n);
    if(n.type === 'LogicalExpression') isAsked(n.left), isAsked(n.right);
  };
  walk(node, (n) => {
    if(n.type === 'CallExpression') called.add(n.callee);
    else if(n.type === 'IfStatement' || n.type === 'ConditionalExpression') isAsked(n.test);
    else if(n.type === 'LogicalExpression' && n.operator === '&&') isAsked(n.left);
    else if(n.type === 'UnaryExpression') isAsked(n.argument);
    else if(n.type === 'PrivateIdentifier') isPrivate = true;
    else if(n.type === 'MemberExpression' && n.object.type === 'ThisExpression' && !n.computed && n.property.type === 'Identifier' && !called.has(n)) held.add(n.property.name);
  });
  const members = {}, statics = {};
  for(const member of node.body.body) {
    if(isPart(member) && !(member.static && member.type === 'PropertyDefinition' && member.value && FN.has(unwrap(member.value).type))) continue;
    if(member.computed || member.key.type !== 'Identifier') continue;
    (member.static ? statics : members)[(member.kind === 'get' || member.kind === 'set' ? member.kind + ' ' : '') + member.key.name] = hashNodes([member]);
  }
  // `static x = () => …` is served in a static block
  for(const [name, init] of staticInits) if(FN.has(unwrap(init).type)) statics[name] = hashNodes([init]);
  const staticData = [...staticInits].filter(([, init]) => !FN.has(unwrap(init).type)).map(([name, init]) => name + hashNodes([init])).join();
  return [hashNodes(node.body.body.filter(isPart)), hashNodes([node]), [...held], members, statics, ...(isPrivate || staticData ? [+isPrivate] : []), ...(staticData ? [staticData] : [])];
}

/** The methods of its own class one calls as it runs, not in a handler it leaves for later */
function ownCalls(fn, methods) {
  const out = new Set();
  const run = new Set([fn]);
  walk(fn, (n) => {
    if(FN.has(n.type) && !run.has(n)) return false;
    if(n.type !== 'CallExpression') return;
    runByCall(n).forEach((each) => run.add(each));
    const callee = unwrap(n.callee);
    if(callee.type === 'MemberExpression' && !callee.computed && unwrap(callee.object).type === 'ThisExpression' && methods.has(callee.property.name)) out.add(callee.property.name);
  });
  return [...out];
}

/** Has a function written in a table compared by its code as `classCode` has a class: the table is compared, not registered as a function is */
function sourceEdits(code, init, readBy) {
  const edits = [];
  walk(init, (n) => {
    if((n.type === 'Property' && (n.method || n.kind !== 'init')) || /^Class/.test(n.type)) return false;
    if(!FN.has(n.type)) return;
    const {texts, deps} = readBy(n);
    edits.push(...around(n, `__hotSource("${hashOf(slice(code, n), texts).slice(0, 10)}", `, `${deps.length ? `, () => [${deps.join(', ')}]` : ''})`));
    return false;
  });
  return edits;
}

const cellName = (name) => '__hotLet$' + name;

function cellLets(code, letNames) {
  const require = createRequire(import.meta.url);
  const babel = require('@babel/core');
  const ast = babel.parseSync(code, {sourceType: 'module', babelrc: false, configFile: false, parserOpts: {errorRecovery: false}});
  const edits = [];
  const celled = new Set();
  babel.traverse(ast, {
    Program(path) {
      for(const name of letNames) {
        const binding = path.scope.getBinding(name);
        if(!binding || (binding.kind !== 'let' && binding.kind !== 'var') || binding.path.parentPath?.parentPath !== path) continue;
        if(binding.path.node.id?.type !== 'Identifier') continue;
        const uses = [...binding.referencePaths, ...binding.constantViolations];
        const inClosure = (p) => !!p.findParent((parent) => parent.isFunction() || parent.isClassProperty() ||
          parent.isClassPrivateProperty() || parent.isStaticBlock());
        if(!uses.some(inClosure)) continue;
        if(binding.referencePaths.some((p) => p.parentPath.isExportSpecifier())) continue;
        celled.add(name);
        const replacement = cellName(name) + '.v';
        const replace = (node, parent) => {
          const shorthand = parent?.type === 'ObjectProperty' && parent.shorthand && (parent.value === node || parent.key === node ||
            (parent.value?.type === 'AssignmentPattern' && parent.value.left === node));
          // Strip the cell receiver from bare calls and tags so their original `this` is preserved.
          const callee = (parent?.type === 'CallExpression' || parent?.type === 'OptionalCallExpression') && parent.callee === node ||
            (parent?.type === 'TaggedTemplateExpression' && parent.tag === node);
          if(shorthand) {
            edits.push({start: node.start, end: node.end, text: `${name}: ${replacement}`});
          } else {
            edits.push({start: node.start, end: node.end, text: callee ? `(0, ${replacement})` : replacement});
          }
        };
        for(const reference of binding.referencePaths) replace(reference.node, reference.parent);
        const targets = (node, parent) => {
          if(!node) return;
          switch(node.type) {
            case 'Identifier': if(node.name === name) replace(node, parent); break;
            case 'ObjectPattern': node.properties.forEach((p) => p.type === 'RestElement' ? targets(p.argument, p) : targets(p.value, p)); break;
            case 'ArrayPattern': node.elements.forEach((e) => targets(e, node)); break;
            case 'AssignmentPattern': targets(node.left, parent); break;
            case 'RestElement': targets(node.argument, node); break;
          }
        };
        for(const violation of binding.constantViolations) {
          const node = violation.node;
          if(node.type === 'AssignmentExpression') targets(node.left, node);
          else if(node.type === 'ForOfStatement' || node.type === 'ForInStatement') targets(node.left, node);
        }
      }
      path.stop();
    }
  });

  const unique = new Map();
  for(const edit of edits) unique.set(edit.start, edit);
  return {celled, edits: [...unique.values()]};
}

// from the end, so the offsets before each edit hold; at one offset an insertion goes before the replacement, and what is
// around more of the code around what is around less (`span`): before what it opens, after what it closes (`isEnd`)
function applyEdits(code, edits) {
  const out = new MagicString(code);
  // a piece of the code moves with the edits made in it
  const moved = edits.flatMap(({text}) => Array.isArray(text) ? text.filter((part) => typeof part !== 'string') : []);
  const isMoved = (edit, {start, end}) => !edit.isForward && edit.start >= start && edit.end <= end;
  const textOf = (part) => typeof part === 'string' ? part : applyEdits(code, edits.filter((edit) => isMoved(edit, part))).slice(part.start, part.end);
  edits = edits.filter((edit) => !moved.some((part) => isMoved(edit, part)) || edit.isForward)
  .map((edit) => Array.isArray(edit.text) ? {...edit, text: edit.text.map(textOf).join('')} : edit);
  edits.sort((a, b) => b.start - a.start || b.end - a.end || (a.span ?? 0) - (b.span ?? 0));
  for(const {start, end, text, isEnd} of edits) {
    if(start !== end) out.update(start, end, text);
    else if(isEnd) out.appendLeft(start, text);
    else out.prependRight(start, text);
  }
  return out;
}

const around = ({start, end}, before, after, span = end - start) => [
  {start, end: start, text: before, isForward: true, span},
  {start: end, end, text: after, isForward: true, isEnd: true, span}
];

export const isComponentName = (name) => /^[A-Z]/.test(name ?? '');
export const isComponentFunction = (fn) => !!fn && FN.has(fn.type) && !fn.async && !fn.generator && fn.params.length < 2;

/** `Row.Title = (props) => ...`: a component solid-refresh does not see */
function memberComponent(statement, components) {
  const assignment = statement.type === 'ExpressionStatement' && unwrap(statement.expression);
  if(assignment?.type !== 'AssignmentExpression' || assignment.operator !== '=') return;
  const left = unwrap(assignment.left), fn = unwrap(assignment.right);
  if(left.type !== 'MemberExpression' || left.computed || !components.has(unwrap(left.object).name) || !isComponentName(left.property.name)) return;
  if(!isComponentFunction(fn)) return;
  return {id: unwrap(left.object).name + '.' + left.property.name, fn};
}

function servedComponents(served, components) {
  const out = [];
  for(const statement of served.ast.body) {
    const member = memberComponent(statement, components);
    if(member) out.push({...member, isMember: true});
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if(declaration?.type !== 'VariableDeclaration') continue;
    for(const {init} of declaration.declarations) {
      const call = unwrap(init);
      if(call?.type !== 'CallExpression' || !/^_?\$\$component$/.test(unwrap(call.callee).name ?? '')) continue;
      out.push({id: call.arguments[1].value, fn: unwrap(call.arguments[2])});
    }
  }
  return out;
}

/** Hands a component's function its instance and has it say so to every component its code makes */
function markCreator(code, fn, createName) {
  const edits = [];
  const [param] = fn.params;
  if(param?.type === 'RestElement') return edits;
  if(!param) {
    const paren = code.indexOf('(', fn.id ? fn.id.end : fn.start) + 1;
    edits.push({start: paren, end: paren, text: '__hotProps, __hotSelf'});
  } else {
    const bare = !code.slice(fn.start, param.start).includes('(');
    if(bare) edits.push({start: param.start, end: param.start, text: '('});
    edits.push({start: param.end, end: param.end, text: bare ? ', __hotSelf)' : ', __hotSelf'});
  }
  if(createName) walk(fn.body, (n) => {
    if(n.type !== 'CallExpression' || !n.arguments.length || unwrap(n.callee).name !== createName) return;
    edits.push({start: n.callee.start, end: n.arguments[0].start, text: '__hotCreate(__hotSelf, '});
  });
  return edits;
}

/**
 * How a function hands on the call it got, whole: with the arguments it does not know of, and before a default or a
 * destructuring of its own. `takeApart` is what it then does with them: text and pieces of the code to move there
 */
function callArguments(code, fn) {
  const isArrow = fn.type === 'ArrowFunctionExpression';
  if(!isArrow && fn.params.every((param) => param.type === 'Identifier' || param.type === 'RestElement')) return {edits: [], text: 'this, arguments', takeApart: []};
  const edits = [], names = [], takeApart = [];
  const rest = fn.params.findIndex((param) => param.type === 'AssignmentPattern' || param.type === 'RestElement');
  fn.params.slice(0, rest === -1 ? undefined : rest).forEach((param, i) => {
    if(param.type === 'Identifier') {
      names.push(param.name);
      return;
    }
    names.push('__hotArg' + i);
    edits.push({start: param.start, end: param.end, text: '__hotArg' + i, isForward: true});
    takeApart.push('var ', param, ` = __hotArg${i};`);
  });
  const last = fn.params[fn.params.length - 1];
  if(rest !== -1) {
    const {start} = fn.params[rest];
    edits.push({start, end: last.end, text: '...__hotRest', isForward: true});
    takeApart.push('var [', {start, end: last.end}, '] = __hotRest;');
  } else if(!last) {
    const paren = code.indexOf('(', fn.start) + 1;
    edits.push({start: paren, end: paren, text: '...__hotRest', isForward: true});
  } else if(code.slice(fn.start, fn.params[0].start).includes('(')) {
    edits.push({start: last.end, end: last.end, text: ', ...__hotRest', isForward: true, isEnd: true});
  } else {
    edits.push(...around(last, '(', ', ...__hotRest)'));
  }
  return {edits, text: isArrow ? `undefined, [${[...names, '...__hotRest'].join(', ')}]` : 'this, arguments', takeApart};
}

// a function that opens something by the habits of this code: it only reads before it does
const OPENS = /^(show|open|confirm|pick|choose)[A-Z]|^\w+Popup$/;

/**
 * Has a function of an evaluation that is no longer the latest pass its call on to the latest one's; one that opens
 * something, itself or by another such function, also say how to open it again: by the same call
 */
function forwardEdits(code, name, fn, openers, canOpen) {
  if(fn.generator) return;
  const {edits, text: args, takeApart} = callArguments(code, fn);
  const opened = [];
  walk(fn.body, (n) => {
    if(n.type !== 'CallExpression') return;
    const callee = unwrap(n.callee).name;
    if(openers.has(callee) && n.arguments.length === openers.get(callee)) {
      opened.push({start: n.end - 1, end: n.end - 1, text: ', __hotOpener', isForward: true, isEnd: true, span: n.end - n.start});
    } else if(canOpen && !n.optional && OPENS.test(callee ?? '') && OPENS.test(name) && callee !== name) {
      opened.push(...around(n.callee, '__hotWithin(__hotOpener, ', ')'));
    }
  });
  const opening = opened.length ?
    `const __hotOpener = __hotOpening(__hotUrl + ${JSON.stringify('#' + name)}, () => ${name}.apply(${args})); if(__hotOpener.isCaller) return __hotOpener.result;` : '';
  const call = `__hotNext.${name}.apply(${args})`;
  const head = [`if(__hotNext?.${name}) return ${call};${opening}`, ...takeApart];
  const {start, end} = fn.body;
  // outside of whatever else is around the same code; what the parameters are by default does not see the names of the body
  const body = fn.body.type === 'BlockStatement' ? takeApart.length ? [
    {start: start + 1, end: start + 1, text: [...head, '{'], isForward: true, span: Infinity},
    {start: end - 1, end: end - 1, text: '}', isForward: true, isEnd: true, span: Infinity}
  ] : [{start: start + 1, end: start + 1, text: head, isForward: true, span: Infinity}] :
    opening || takeApart.length ? around(fn.body, ['{', ...head, 'return ('], ');}', Infinity) :
    around(fn.body, `__hotNext?.${name} ? ${call} : (`, ')', Infinity);
  return {edits: [...edits, ...opened, ...body], opens: !!opened.length};
}

/** The classes whose work is made again when their code changes (`hotHostsBy` of @helpers/hotModule), so that a changed constructor takes no reload */
function remadeClasses(ast, classNames) {
  const out = new Set();
  for(const statement of ast.body) walk(statement, (n) => {
    if(FN.has(n.type) || /^Class/.test(n.type)) return false;
    if(n.type === 'CallExpression' && unwrap(n.callee).name === 'hotHostsBy') out.add(unwrap(n.arguments[2]).name);
  });
  return classNames.filter((name) => out.has(name));
}

/** Has `new` of an earlier evaluation's class make an instance of the latest one */
function forwardConstructor(name, classNode) {
  const forward = `if(new.target === ${name} && __hotNextClasses?.${name}) return new __hotNextClasses.${name}(...arguments);`;
  const constructor = classNode.body.body.find((member) => member.type === 'MethodDefinition' && member.kind === 'constructor');
  const position = (constructor ? constructor.value.body : classNode.body).start + 1;
  return {
    start: position,
    end: position,
    text: constructor ? forward : classNode.superClass ? `constructor() {${forward}super(...arguments);}` : `constructor() {${forward}}`,
    isForward: true
  };
}

// what makes elements by the habits of this code: `ButtonIcon(…)`, `createSearchGroup(…)`, `wrapPhoto(…)`, `i18n(…)`
const MAKER = /^([A-Z]|(make|render|wrap)[A-Z]|create(?!Signal|Memo|Effect|Computed|Render|Root|Store|Context|Selector|Resource|Popup)[A-Z]|i18n$)/;

function makesElement(call, templates) {
  const callee = unwrap(call.callee);
  if(callee.type === 'Identifier') return templates.has(callee.name) || MAKER.test(callee.name);
  return callee.type === 'MemberExpression' && !callee.computed && callee.object.name === 'document' && /^createElement(NS)?$/.test(callee.property.name);
}

/** Has the elements that code outside of components makes say whose code made them: nothing runs that code again by itself */
function madeEdits(served, names, remade) {
  const edits = [];
  const renders = new Set(served.ast.body.flatMap((statement) => statement.type === 'ImportDeclaration' && /solid(-js)?\/web/.test(statement.source.value) ?
    statement.specifiers.filter(({imported}) => imported?.name === 'render').map(({local}) => local.name) : []));
  const mark = (key, node) => walk(node, (n) => {
    if(n.type !== 'CallExpression') return;
    if(makesElement(n, served.templates)) edits.push(...around(n, `__hotMade(${key}, `, ')'));
    // what it fills with components alone
    else if(renders.has(unwrap(n.callee).name) && n.arguments[1]) edits.push(...around(n.arguments[1], `__hotMade(${key}, `, ')'));
  });
  for(const [name, fn] of servedFunctions(served)) if(names.has(name)) mark(`__hotUrl + ${JSON.stringify('#' + name)}`, fn.body);
  for(const [name, classNode] of served.classes) {
    if(!names.has(name)) continue;
    for(const member of classNode.body.body) {
      if(member.type !== 'MethodDefinition' || member.computed || member.key.type !== 'Identifier') continue;
      // a changed constructor reloads, unless its work is made again
      if(member.kind === 'constructor' && !remade.includes(name)) continue;
      mark(`"class:" + __hotUrl + ${JSON.stringify('#' + name + '.' + member.key.name)}`, member.value.body);
    }
  }
  return edits;
}

const POPUP = /(^|\/)indexTsx(\.tsx)?$/;

function servedFunctions(served) {
  const out = new Map();
  const constructors = new Set();
  walk(served.ast, (n) => {
    if(n.type === 'NewExpression') constructors.add(unwrap(n.callee).name);
  });
  const add = (name, fn) => !constructors.has(name) && out.set(name, fn);
  for(const statement of served.ast.body) {
    const declaration = /^Export(Named|Default)Declaration$/.test(statement.type) ? statement.declaration : statement;
    if(declaration?.type === 'FunctionDeclaration' && declaration.id) add(declaration.id.name, declaration);
    else if(declaration?.type === 'FunctionDeclaration' || (statement.type === 'ExportDefaultDeclaration' && FN.has(declaration.type))) add(ANONYMOUS_DEFAULT, declaration);
    else if(declaration?.type === 'VariableDeclaration') {
      for(const {id, init} of declaration.declarations) {
        const fn = unwrap(init);
        if(id.type === 'Identifier' && fn && FN.has(fn.type)) add(id.name, fn);
      }
    }
  }
  return out;
}

/** The whole code of a declaration: its hash, with all of the module it leads to, and what it reads of other modules (added to `allDeps`) */
function wholeCode(name, node, names, analysis, source, runtimeDeps, allDeps) {
  const {texts, deps, later} = madeWith([...referencedNames(node, names)].filter((ref) => ref !== name), analysis, source);
  const read = runtimeDeps([...deps, ...later]);
  read.forEach((dep) => allDeps.add(dep));
  return [hashOf(slice(source, node) + importsOf(read, analysis), texts), read];
}

/** Of those names, which import each is: the code that reads them is the same when an import statement alone is edited */
const importsOf = (names, {bindings}) => names.map((name) => {
  const info = bindings.get(name);
  return info?.kind === 'import' ? `\0${name}=${info.imported}@${info.source}` : '';
}).join('');

// what a value was made with counts with its code, what is only held does not: hence `()name`, or `()()name` for what was called
const thunk = (names, called) => names.length ?
  `() => ({${names.map((name) => called?.has(name) ? `"()${called.get?.(name) ? '()' : ''}${name}": ${name}` : name).join(', ')}})` :
  undefined;

/**
 * @param {string} source the module's source as the author wrote it
 * @param {string} code what the other plugins made of it, as it will be served
 * @param {{lang: 'ts' | 'tsx' | 'js' | 'jsx', url?: string, accepts?: boolean}} options `accepts`: it takes its own updates where it can
 * @returns {string | undefined} the code with the calls added, nothing for a module that is to be left as it is (`@refresh skip`)
 */
export function transformForHot(source, code, options) {
  return hotTransform(source, code, options)?.out.toString();
}

/**
 * The same, with the source map of the edits (`map: null` when no column of the module's own code moves)
 * @param {string} source
 * @param {string} code
 * @param {{lang: 'ts' | 'tsx' | 'js' | 'jsx', id: string}} options
 */
export function transformForHotWithMap(source, code, options) {
  const result = hotTransform(source, code, options);
  if(!result) return;
  const {out, movesCode} = result;
  return {code: out.toString(), map: movesCode ? out.generateMap({hires: 'boundary', source: options.id}) : null};
}

const LINE_END = /[ \t]*(?:\r?\n|$)/y;
const atLineEnd = (code, position) => {
  LINE_END.lastIndex = position;
  return LINE_END.test(code);
};

const BUILTINS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Array', 'Object', 'RegExp', 'Date', 'Error', 'Promise',
  'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array',
  'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView', 'ArrayBuffer',
  'Intl', 'BroadcastChannel', 'Image', 'Blob', 'OffscreenCanvas', 'FinalizationRegistry', 'AbortController', 'Function']);
const STATE_CALLS = new Set(['createRoot', 'createSignal', 'createStore', 'createMutable', 'createReaction', 'createContext', 'createComponentContext', 'setInterval']);
const LISTEN_CALLS = new Set(['addEventListener', 'addMultipleEventsListeners', 'setInterval', 'bindActiveWindowListener', 'onAppWindowChange', 'onBeforeAppWindowChange']);
// Called at the top level, any other function of another module may listen to something, and would once more each time this one runs
const REPEATABLE_CALLS = new Set(['hotListen', 'hotEffect', 'hotHostsBy', 'keepMe', 'registerHotReloadGuard', 'defineStories', 'defineScreenshotStories', 'setWorkerProxy', 'preloadTrackingMonkey']);

/** Whether a statement of the module sets something up each time it runs: a top-level construct of a class, a Solid root, signal or store, a custom element, a listener. A declaration's value is kept, a `define` behind `if(!customElements.get(name))` runs once */
export function setsUpAtTopLevel(ast, source) {
  const own = new Map();
  for(const statement of ast.body) {
    const declaration = /^Export(Named|Default)Declaration$/.test(statement.type) ? statement.declaration : statement;
    if(declaration?.type === 'FunctionDeclaration') own.set(declaration.id?.name, declaration);
    else if(declaration?.type === 'VariableDeclaration') declaration.declarations.forEach(({id, init}) => FN.has(unwrap(init)?.type) && own.set(id.name, unwrap(init)));
  }
  const seen = new Set();
  const isRepeatable = (name) => {
    if(!own.has(name)) return REPEATABLE_CALLS.has(name);
    if(seen.has(name)) return true;
    seen.add(name);
    let found = false;
    walk(own.get(name), (n) => {
      if(found) return false;
      const callee = n.type === 'CallExpression' && unwrap(n.callee);
      if(!callee) return;
      const called = callee.type === 'Identifier' ? callee.name : callee.property?.name;
      found = LISTEN_CALLS.has(called) || STATE_CALLS.has(called) || callee.type === 'Identifier' && own.has(called) && !isRepeatable(called);
    });
    return !found;
  };
  return ast.body.some((statement) => {
    if(statement.type === 'IfStatement' && /customElements\.get\(/.test(slice(source, statement.test))) return false;
    const declaration = /^Export(Named|Default)Declaration$/.test(statement.type) ? statement.declaration : statement;
    if(declaration?.type === 'VariableDeclaration' || statement.type === 'ExportDefaultDeclaration') return false;
    let expression = statement.type === 'ExpressionStatement' && unwrap(statement.expression);
    while(expression.type === 'UnaryExpression' || expression.type === 'AwaitExpression') expression = unwrap(expression.argument);
    let found = expression.type === 'CallExpression' && unwrap(expression.callee).type === 'Identifier' && !isRepeatable(unwrap(expression.callee).name);
    walk(statement, (n, parent, key) => {
      if(found || /^Class/.test(n.type) || (FN.has(n.type) && !(parent?.type === 'CallExpression' && key === 'callee'))) return false;
      const callee = /^(New|Call)Expression$/.test(n.type) && unwrap(n.callee);
      if(!callee) return;
      if(n.type === 'NewExpression') found = callee.type === 'Identifier' && !BUILTINS.has(callee.name);
      else if(callee.type === 'Identifier') found = STATE_CALLS.has(callee.name);
      else if(callee.type === 'MemberExpression') found = LISTEN_CALLS.has(callee.property.name) || (callee.property.name === 'define' && callee.object.name === 'customElements');
    });
    return found;
  });
}

/** Whether a module can be run again alone: the ones importing it keep its functions, classes and state, but would read an exported `let`, or a namespace's state, of the previous run */
const standsAlone = ({ast, bindings, exportedLocals}, source) => !setsUpAtTopLevel(ast, source) && ![...exportedLocals].some((name) => bindings.get(name)?.kind === 'let') &&
  ![...bindings.values()].some(({kind}) => kind === 'namespace');

export const acceptsItself = (source, lang) => !/@refresh (reload|skip)/.test(source) && standsAlone(analyzeSource(source, lang), source);

function hotTransform(source, code, {lang, url, accepts}) {
  // its functions are read as text, to run in another realm: nothing of this one may be in them, and who read them does not know of a
  // change; or its functions are not to be called again as they were
  if(/@refresh skip/.test(source)) {
    if(!accepts) return;
    const out = new MagicString(code);
    out.append(`\nimport {reloadPage as __hotReload} from ${JSON.stringify(REGISTRY)};import.meta.hot.accept(() => __hotReload(${url ? JSON.stringify(url) : 'import.meta.url'}, 'it takes no hot updates (@refresh skip)'));`);
    return {out, movesCode: false};
  }

  const analysis = analyzeSource(source, lang);
  const {bindings, exportedLocals} = analysis;
  const served = analyzeServed(code);
  source = comparable(source, analysis.ast);
  const bareCode = comparable(code, served.ast);
  // state is kept as it is, under a name of its own; data is told by one from what an edit makes of it
  const isDataByDefault = served.defaults.length === 1 && served.defaults[0].type !== 'Identifier' && !bindings.get('default')?.isDefault;
  if(bindings.get(ANONYMOUS_DEFAULT) || isDataByDefault) {
    const statement = served.ast.body.find((each) => each.type === 'ExportDefaultDeclaration' && (isDataByDefault || FN.has(each.declaration.type) && !each.declaration.id));
    if(statement) {
      const fn = statement.declaration;
      if(fn.type === 'FunctionDeclaration' || fn.type === 'FunctionExpression') {
        const paren = code.indexOf('(', fn.start);
        served.edits.push({start: paren, end: paren, text: ' ' + ANONYMOUS_DEFAULT});
      } else {
        served.edits.push({start: statement.start, end: fn.start, text: `const ${ANONYMOUS_DEFAULT} = `});
        served.edits.push({start: statement.end, end: statement.end, text: `export default ${ANONYMOUS_DEFAULT};`});
      }
      served.names.add(ANONYMOUS_DEFAULT);
      served.exportEntries.push({exported: 'default', local: ANONYMOUS_DEFAULT});
    } else {
      bindings.delete(ANONYMOUS_DEFAULT);
    }
  }

  // solid-refresh's proxies render the latest version, so they are the same across evaluations
  const components = new Set([...code.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*_?\$\$component\(/g)].map((match) => match[1]));
  for(const name of components) {
    const info = bindings.get(name);
    if(info) info.kind = 'component';
  }
  const remade = remadeClasses(analysis.ast, [...served.classes.keys()]);
  served.edits.push(...madeEdits(served, new Set([...bindings].filter(([, {kind}]) => kind === 'fn' || kind === 'class').map(([name]) => name)), remade));
  const forwards = analysis.forwards = new Set();
  const opens = new Set();
  // what opens, by its name here, with how many arguments its author gives it: the opener goes after them
  const openers = new Map();
  // what a worker loads as well cannot import @helpers/hotModule
  if(accepts !== false) for(const statement of served.ast.body) {
    if(statement.type !== 'ImportDeclaration') continue;
    for(const {imported, local} of statement.specifiers) {
      if(imported?.name === 'createPopup' && POPUP.test(statement.source.value)) openers.set(local.name, 1);
      else if(imported?.name === 'hotReopen' && /\/hotModule(\.ts)?$/.test(statement.source.value)) openers.set(local.name, 3);
    }
  }
  for(const [name, fn] of servedFunctions(served)) {
    if(bindings.get(name)?.kind !== 'fn') continue;
    const forwarding = forwardEdits(code, name, fn, openers, accepts !== false);
    if(!forwarding) continue;
    served.edits.push(...forwarding.edits);
    forwards.add(name);
    if(forwarding.opens) opens.add(name);
  }
  // a function it calls passes the call on to the latest one by itself
  const dataReadBy = (fn) => {
    const isData = (name) => bindings.get(name).kind === 'table' || bindings.get(name).kind === 'import' && served.names.has(name);
    const {texts, deps} = madeWith([...referencedNames(fn, new Set(bindings.keys()))].filter(isData), analysis, source, new Map());
    return {texts, deps: deps.filter((name) => bindings.get(name).kind === 'import' && served.names.has(name))};
  };
  for(const [name, info] of bindings) {
    const init = info.kind === 'table' && served.declarators.get(name)?.declarator.init;
    if(init) served.edits.push(...sourceEdits(bareCode, init, dataReadBy));
  }
  const isRefreshed = /\$\$refresh\(/.test(code);
  const isAcceptedHere = accepts && !analysis.selfAccepting && !isRefreshed && !/\$\$decline\(/.test(code) && standsAlone(analysis, source);
  const selfAccepting = analysis.selfAccepting || isRefreshed || isAcceptedHere;
  const edits = served.edits;
  const stable = new Set();
  const runtimeDeps = (deps) => deps.filter((name) => served.names.has(name) && !stable.has(name));

  const letNames = [...bindings].filter(([name, info]) => info.kind === 'let' && !exportedLocals.has(name) && served.declarators.get(name)).map(([name]) => name);
  let celled = new Set();
  if(letNames.length) {
    const result = cellLets(code, letNames);
    celled = result.celled;
    edits.push(...result.edits);
  }

  // made once, with the state; a table such a statement reads is kept with it, since the statement acted on the first one
  const allNames = new Set(bindings.keys());
  const keptNames = () => {
    const out = new Set([...[...bindings].filter(([name, info]) => info.kind === 'state' && served.names.has(name)).map(([name]) => name), ...celled]);
    for(let grew = true; grew;) {
      grew = false;
      for(const [name, info] of bindings) {
        if(info.kind !== 'alias' || out.has(name) || !out.has(rootName(info.init))) continue;
        out.add(name);
        grew = true;
      }
    }
    return out;
  };
  let kept = keptNames();
  let wrapped = [];
  for(let changed = true; changed;) {
    changed = false;
    wrapped = served.ast.body.filter((statement) => WRAPPABLE.has(statement.type) && actsOn(statement, kept) && wrappable(statement));
    for(const statement of wrapped) {
      for(const name of referencedNames(statement, allNames)) {
        const info = bindings.get(name);
        if(info?.kind !== 'table' || !info.declarator || served.declarators.get(name)?.kind !== 'const') continue;
        for(const each of info.names) bindings.get(each).kind = 'state';
        changed = true;
      }
    }
    if(changed) kept = keptNames();
  }

  for(const [name, info] of bindings) if(info.kind === 'state' || celled.has(name)) stable.add(name);

  // a dynamic import loads the URL its evaluation named, stamped before any later edit: every run registers the imports anew
  const lateImports = {};
  walk(served.ast, (n) => {
    if(n.type !== 'ImportExpression') return;
    const source = unwrap(n.source);
    const specifier = source.type === 'Literal' ? source.value : source.type === 'TemplateLiteral' && !source.expressions.length ? source.quasis[0].value.cooked : undefined;
    if(typeof(specifier) !== 'string') return;
    edits.push({start: n.start, end: n.end, text: `__hotImport(__hotUrl, ${JSON.stringify(specifier)})`});
    lateImports[specifier] ??= code.slice(n.start, n.end);
  });

  // the last arguments of what runs once: the hash of its code, and what that reads of other modules
  const madeOf = (node, text) => {
    const {texts, deps, called} = madeWith([...referencedNames(node, allNames)], analysis, source, immediateNames(node, allNames));
    const depsThunk = thunk(runtimeDeps(deps), called);
    return `, ${JSON.stringify(hashOf(text, texts))}${depsThunk ? ', ' + depsThunk : ''}`;
  };

  const keep = (key, init, original, wrapAsCell) => {
    const tail = madeOf(original ?? {type: 'EmptyStatement'}, original ? slice(source, original) : 'undefined') + ')';
    const head = `__hotKeep(__hotUrl, ${JSON.stringify(key)}, () => (`;
    if(wrapAsCell) {
      return init ?
        [{start: init.start, end: init.start, text: head + '{v: ('}, {start: init.end, end: init.end, text: ')})' + tail}] :
        null;
    }
    return [{start: init.start, end: init.start, text: head}, {start: init.end, end: init.end, text: ')' + tail}];
  };

  const keptDeclarators = new Set();
  for(const [name, info] of bindings) {
    if(info.kind !== 'state' || info.isDefault) continue;
    const served_ = served.declarators.get(name);
    if(!served_ || served_.kind !== 'const' || !served_.declarator.init || keptDeclarators.has(served_.declarator)) continue;
    keptDeclarators.add(served_.declarator);
    const key = info.names.length > 1 ? info.names.join(',') : name;
    const init = served_.declarator.init;
    const callee = init.type === 'CallExpression' && unwrap(init.callee);
    if(callee?.type === 'Identifier' && /^_?\$\$context$/.test(callee.name) && init.arguments.length === 3) {
      // Keep the context but rerun Solid Refresh's registration, which invalidates updates when a context is missing.
      edits.push(...keep(key, init.arguments[2], info.init));
    } else {
      edits.push(...keep(key, init, info.init));
    }
  }

  const defaultInfo = bindings.get('default');
  if(defaultInfo?.isDefault && served.defaults.length === 1) {
    edits.push(...keep('default', served.defaults[0], defaultInfo.init));
  }

  for(const name of celled) {
    const info = bindings.get(name);
    const {declarator} = served.declarators.get(name);
    if(declarator.id.type !== 'Identifier') {
      continue;
    }
    edits.push({start: declarator.id.start, end: declarator.id.end, text: cellName(name)});
    if(declarator.init) {
      edits.push(...keep('let ' + name, declarator.init, info.init, true));
    } else {
      const fingerprint = hash('undefined');
      edits.push({start: declarator.id.end, end: declarator.id.end, text: ` = __hotKeep(__hotUrl, ${JSON.stringify('let ' + name)}, () => ({v: undefined}), ${JSON.stringify(fingerprint)})`});
    }
  }

  let statementIndex = 0;
  for(const statement of wrapped) {
    edits.push({start: statement.start, end: statement.start, text: `__hotStatement(__hotUrl, "statement ${statementIndex++}", () => {`});
    edits.push({start: statement.end, end: statement.end, text: `}${madeOf(statement, slice(bareCode, statement))});`});
  }

  const trailer = [];
  // every module says how many: an edit may remove the last of them
  trailer.push(`__hotStatements(__hotUrl, ${statementIndex});`);
  const classNames = [...bindings].filter(([name, info]) => info.kind === 'class' && served.names.has(name)).map(([name]) => name);
  if(classNames.length) {
    const names = new Set(bindings.keys());
    const held = new Set();
    const calls = new Set();
    for(const name of classNames) {
      const own = classHeldNames(bindings.get(name).node, names, new Set(classNames));
      own.held.forEach((ref) => held.add(ref));
      own.calls.forEach((ref) => calls.add(ref));
    }
    const {texts, deps, called} = madeWith([...held], analysis, source, calls);
    const others = classNames.filter((name) => !remade.includes(name)).flatMap((name) => [...classHeldNames(bindings.get(name).node, names, new Set(classNames)).held]);
    const heldByOthers = remade.length && others.length ? madeWith(others, analysis, source, calls) : undefined;
    const sources = Object.fromEntries([...texts].sort(([a], [b]) => a < b ? -1 : 1).map(([name, code]) => [name, hash(code)]));
    const depsThunk = thunk(runtimeDeps(deps), called);
    const construction = {};
    for(const name of classNames) {
      const calls = constructionCalls(bindings.get(name).node);
      if(calls.length) construction[name] = calls;
    }
    const methods = {};
    const methodDeps = new Set();
    for(const name of classNames) {
      const info = {};
      const ownMethods = new Set(bindings.get(name).node.body.body.filter((member) => member.type === 'MethodDefinition' && !member.computed).map((member) => member.key.name));
      for(const member of bindings.get(name).node.body.body) {
        if(member.type !== 'MethodDefinition' || member.kind === 'constructor' || member.static || member.computed) continue;
        const isRunByConstructor = construction[name]?.includes(member.key.name);
        const refs = referencedNames(member.value, names);
        const {texts, deps} = madeWith([...refs], analysis, source, isRunByConstructor ? immediateNames(member.value.body, names) : new Set());
        const read = runtimeDeps(deps);
        // with the functions that pass its calls on: what it made is by their earlier code
        const whole = madeWith([...refs], analysis, source).texts;
        const calls = ownCalls(member.value, ownMethods);
        if(!whole.size && !read.length && !calls.length) continue;
        info[member.key.name] = [hashOf('', texts), read, hashOf('', whole), ...(calls.length ? [calls] : [])];
        read.forEach((dep) => methodDeps.add(dep));
      }
      if(Object.keys(info).length) methods[name] = info;
    }
    const statics = {};
    for(const name of classNames) {
      const members = bindings.get(name).node.body.body.filter((member) => member.static &&
        (member.type === 'MethodDefinition' || (member.type === 'PropertyDefinition' && member.value && FN.has(unwrap(member.value).type))));
      if(!members.length) continue;
      const {texts, deps} = madeWith(members.flatMap((member) => [...referencedNames(member.value, names)]), analysis, source);
      const read = runtimeDeps(deps);
      statics[name] = [hashOf(members.map((member) => slice(source, member)).join('\n'), texts), read];
      read.forEach((dep) => methodDeps.add(dep));
    }
    const markup = {};
    if(served.templates.size) {
      for(const name of classNames) {
        const servedClass = served.classes.get(name);
        const parts = servedClass && classMarkup(servedClass, served.templates);
        if(parts && Object.keys(parts).length) markup[name] = parts;
      }
    }
    // the whole of each class, for what shows its work to be made again when any of it changes
    const codes = {};
    for(const name of classNames) codes[name] = wholeCode(name, bindings.get(name).node, allNames, analysis, source, runtimeDeps, methodDeps);
    const args = [
      JSON.stringify(sources),
      depsThunk ?? 'undefined',
      Object.keys(construction).length ? JSON.stringify(construction) : 'undefined',
      Object.keys(methods).length ? JSON.stringify(methods) : 'undefined',
      thunk([...methodDeps].sort()) ?? 'undefined',
      Object.keys(statics).length ? JSON.stringify(statics) : 'undefined',
      Object.keys(markup).length ? JSON.stringify(markup) : 'undefined',
      JSON.stringify(codes),
      JSON.stringify(Object.fromEntries(classNames.filter((name) => served.classes.has(name)).map((name) => [name, classCode(bareCode, served.classes.get(name), servedStaticInits(served, name))])))
    ];
    if(remade.length) {
      remade.forEach((name) => edits.push(forwardConstructor(name, served.classes.get(name))));
      args.push(JSON.stringify(remade), '(next) => __hotNextClasses = next');
      if(heldByOthers) args.push(JSON.stringify([...new Set([...heldByOthers.texts.keys(), ...heldByOthers.deps])]));
    }
    trailer.push(`__hotClasses(__hotUrl, {${classNames.join(', ')}}${args.map((arg) => ', ' + arg).join('')});`);

    for(const name of classNames) {
      const fields = staticStateFields(bindings.get(name).node);
      if(!fields.length) continue;
      const inits = servedStaticInits(served, name);
      for(const {name: field, init} of fields) {
        const servedInit = inits.get(field);
        if(servedInit) edits.push(...keep(`${name}.${field}`, servedInit, init));
      }
    }
  }

  const namespaces = [...bindings].filter(([name, info]) => info.kind === 'namespace' && served.names.has(name)).map(([name]) => name);
  if(namespaces.length) trailer.push(`__hotNamespaces(__hotUrl, ${JSON.stringify(namespaces)});`);

  const registryName = code.match(/\bconst ([\w$]+) = _?\$\$registry\(\)/)?.[1];
  const componentName = code.match(/\$\$component as ([\w$]+)/)?.[1];
  if(registryName) {
    const members = new Map(analysis.ast.body.map((statement) => memberComponent(statement, components)).filter(Boolean).map(({id, fn}) => [id, fn]));
    const createName = code.match(/\bcreateComponent as ([\w$]+)/)?.[1];
    const codes = {};
    const allDeps = new Set();
    for(const {id, fn, isMember} of servedComponents(served, components)) {
      if(isMember) {
        edits.push({start: fn.start, end: fn.start, text: `${componentName}(${registryName}, ${JSON.stringify(id)}, `});
        edits.push({start: fn.end, end: fn.end, text: ')'});
      }
      edits.push(...markCreator(code, fn, createName));
      const node = members.get(id) ?? bindings.get(id)?.node;
      if(node) codes[id] = wholeCode(id, node, allNames, analysis, source, runtimeDeps, allDeps);
    }
    trailer.push(`__hotUpdate(__hotUrl, ${registryName}, ${JSON.stringify(codes)}, ${thunk([...allDeps].sort()) ?? '() => ({})'});`);
  }

  const tables = [...bindings].filter(([name, info]) => info.kind === 'functions' && served.names.has(name)).map(([name]) => name);
  if(tables.length) {
    const infos = {};
    const allDeps = new Set();
    for(const name of tables) infos[name] = wholeCode(name, bindings.get(name).node, allNames, analysis, source, runtimeDeps, allDeps);
    trailer.push(`__hotTables(__hotUrl, {${tables.join(', ')}}, ${JSON.stringify(infos)}, ${thunk([...allDeps].sort()) ?? '() => ({})'});`);
  }

  const functions = [...bindings].filter(([name, info]) => info.kind === 'fn' && served.names.has(name)).map(([name]) => name);
  if(functions.length) {
    const infos = {};
    const allDeps = new Set();
    for(const name of functions) {
      const {texts, deps, called, later} = madeWith([name], analysis, source);
      const depNames = runtimeDeps([...deps, ...later]);
      depNames.forEach((dep) => allDeps.add(dep));
      const calls = depNames.filter((dep) => called.get(dep));
      infos[name] = [hashOf(importsOf(depNames, analysis), texts), depNames, ...(forwards.has(name) || calls.length ? [forwards.has(name) ? opens.has(name) ? 2 : 1 : 0] : []), ...(calls.length ? [calls] : [])];
    }
    trailer.push(`__hotFunctions(__hotUrl, () => ({${functions.join(', ')}}), ${JSON.stringify(infos)}, ${thunk([...allDeps].sort()) ?? '() => ({})'}, (next) => __hotNext = next);`);
  }

  const reexportImports = [];
  if(selfAccepting) {
    const entries = served.exportEntries
    .filter(({local}) => served.names.has(local) && !celled.has(local))
    .map(({exported, local}) => exported === local ? local : `${JSON.stringify(exported)}: ${local}`);
    const nameOf = (node) => node.type === 'Literal' ? node.value : node.name;
    served.reexports.forEach((statement, index) => {
      const namespace = '__hotReexport$' + index;
      reexportImports.push(`import * as ${namespace} from ${JSON.stringify(statement.source.value)};`);
      if(statement.type === 'ExportAllDeclaration') {
        entries.push(`${JSON.stringify(statement.exported ? nameOf(statement.exported) : '*' + statement.source.value)}: ${namespace}`);
      } else {
        for(const specifier of statement.specifiers) {
          if(specifier.exportKind === 'type') continue;
          entries.push(`${JSON.stringify(nameOf(specifier.exported))}: ${namespace}[${JSON.stringify(nameOf(specifier.local))}]`);
        }
      }
    });
    // Register even an empty export set so removing the last export is detected.
    trailer.push(`__hotExports(__hotUrl, () => ({${entries.join(', ')}}), (reason) => import.meta.hot?.invalidate(reason));`);
    if(isAcceptedHere) trailer.push('if(import.meta.hot) import.meta.hot.accept();');
  }

  const prelude = `import {keepValue as __hotKeep, keepClasses as __hotClasses, keepExports as __hotExports, keepFunctions as __hotFunctions, keepNamespaces as __hotNamespaces, keepTables as __hotTables, keepMade as __hotMade, keepSource as __hotSource, keepStatement as __hotStatement, endStatements as __hotStatements, beginEvaluation as __hotBegin, keepImports as __hotImports, latestImport as __hotImport} from ${JSON.stringify(REGISTRY)};${registryName ? `import {$$create as __hotCreate, $$update as __hotUpdate} from ${JSON.stringify(REFRESH)};` : ''}${opens.size ? `import {hotOpening as __hotOpening, hotWithin as __hotWithin} from ${JSON.stringify(HOT_MODULE)};` : ''}${reexportImports.join('')}const __hotUrl = ${url ? JSON.stringify(url) : 'import.meta.url'};var __hotNext, __hotNextClasses;__hotBegin(__hotUrl);${
    Object.keys(lateImports).length ? `__hotImports(__hotUrl, {${Object.entries(lateImports).map(([specifier, text]) => `${JSON.stringify(specifier)}: () => ${text}`).join(', ')}});` : ''
  }`;
  // at the end of the first import's line, if nothing follows: no column of the module's own code moves
  const first = served.ast.body[0];
  const preludeAt = first?.type === 'ImportDeclaration' && atLineEnd(code, first.end) ? first.end : 0;
  edits.push({start: preludeAt, end: preludeAt, text: prelude});
  // a function on one line is a few columns off rather than have every module pay for a map
  const movesCode = edits.some(({start, end, isForward}) => !isForward && (start !== end || !atLineEnd(code, start)));
  const out = applyEdits(code, edits);
  if(trailer.length) out.append('\n' + trailer.join(''));
  return {out, movesCode};
}
