// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {transformSync} from 'esbuild';
import {readFileSync} from 'node:fs';
import {SourceMap} from 'node:module';
// @ts-ignore a dev server script, plain JavaScript
import {transformForHot, transformForHotWithMap} from '../../scripts/hot-module-transform.mjs';
import {beginEvaluation, endStatements, findMadeWith, fingerprint, keepClasses, keepExports, keepFunctions, keepImports, keepMade, keepNamespaces, keepSource, keepStatement, keepTables, keepValue, latestImport, reachesClass, reachesCode, reachesFunction, setReloadHandler, takeChangedCode, takeOutdatedClasses} from '@helpers/hotRegistry';

const compile = (source: string) => transformSync(source, {loader: 'ts', format: 'esm', target: 'esnext', charset: 'utf8'}).code;
const transform = (source: string, served = compile(source)): string => transformForHot(source, served, {lang: 'ts'}) ?? served;

let modules = 0;
let reloaded: string[] = [];
// the modules that import one run again instead of the page being reloaded
let invalidated: string[] = [];
beforeEach(() => {
  reloaded = [];
  invalidated = [];
  setReloadHandler((path, reason) => reloaded.push(reason));
});
afterEach(() => setReloadHandler(undefined));
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function evaluator() {
  const url = `/src/transform-test-${++modules}.ts`;
  return (source: string, served?: string, print = (code: string) => code) => {
    const out = print(transform(source, served ?? compile(source)))
    .replace(/^import \{[^}]*\} from "\/src\/helpers\/hotRegistry\.ts";const __hotUrl = import\.meta\.url;/, '')
    .replace(/^export /gm, '')
    .replace(/import\.meta\.hot/g, '__hotContext');
    expect(out).not.toMatch(/^\s*import /m);
    new Function('__hotKeep', '__hotClasses', '__hotExports', '__hotFunctions', '__hotNamespaces', '__hotTables', '__hotMade', '__hotSource', '__hotStatement', '__hotStatements', '__hotBegin', '__hotImports', '__hotImport', '__hotUrl', '__hotContext', 'hotHostsBy', out)(keepValue, keepClasses, keepExports, keepFunctions, keepNamespaces, keepTables, keepMade, keepSource, keepStatement, endStatements, beginEvaluation, keepImports, latestImport, url, {accept: () => {}, invalidate: (reason: string) => invalidated.push(reason)}, () => {});
    return (globalThis as any).__out;
  };
}

describe('the hot transform: what it keeps', () => {
  it('keeps state, makes tables and functions again', () => {
    const out = transform(`
const cache = new Map<string, number>();
const SIZES = {inline: 14, block: 20};
const PENDING: number[] = [];
const ORDER = [3, 1, 2];
const format = (x: number) => x * 2;
function sortIt() { ORDER.sort(); }
export const store = createStore();
declare function createStore(): object;
`);
    expect(out).toMatch(/const cache = (\/\* @__PURE__ \*\/ )?__hotKeep\(__hotUrl, "cache", \(\) => \(new Map\(\)\), /);
    expect(out).toContain('const SIZES = { inline: 14, block: 20 };');
    expect(out).toContain('const PENDING = __hotKeep(__hotUrl, "PENDING", () => ([])');
    expect(out).toContain('const ORDER = __hotKeep(__hotUrl, "ORDER"');
    expect(out).toContain('const format = (x, ...__hotRest) => __hotNext?.format ? __hotNext.format.apply(undefined, [x, ...__hotRest]) : (x * 2);');
    expect(out).toContain('const store = __hotKeep(__hotUrl, "store", () => (createStore())');
  });

  it('keeps what solid-refresh made of a context, and leaves its components alone', () => {
    const source = `
import {createContext} from 'solid-js';
export const Ctx = createContext(1);
export const Button = (props: {}) => 1;
export function showButton() { return Button({}); }
`;
    const served = `import { createContext } from 'solid-js';
import { $$registry as _$$registry, $$component as _$$component, $$context as _$$context, $$refresh as _$$refresh } from "/@solid-refresh";
const _REGISTRY = _$$registry();
export const Ctx = _$$context(_REGISTRY, "Ctx", createContext(1));
export const Button = _$$component(_REGISTRY, "Button", (props) => 1);
export function showButton() { return Button({}); }
if (import.meta.hot) {
  _$$refresh("vite", import.meta.hot, _REGISTRY);
  import.meta.hot.accept();
}
`;
    const out = transform(source, served);
    expect(out).toContain('const Ctx = _$$context(_REGISTRY, "Ctx", __hotKeep(__hotUrl, "Ctx", () => (createContext(1))');
    expect(out).toContain('const Button = _$$component(');
    expect(out).toContain('const _REGISTRY = _$$registry();');
    expect(out).toContain('__hotExports(__hotUrl, () => ({Ctx, Button, showButton}), ');
    expect(out).toMatch(/__hotFunctions\(__hotUrl, \(\) => \(\{showButton\}\), \{"showButton":\["[^"]+",\["Button"\],1\]\}, /);
  });

  it('hands components what they are made of, and has them say who makes what', () => {
    const source = `
import {Icon} from './icon';
import {format} from './format';
const SIZES = {big: 2};
export const Row = (props: {size: number}) => <div>{format(SIZES.big)}<Icon /></div>;
Row.Title = () => <b><Icon /></b>;
`;
    const served = `import { createComponent as _$createComponent } from "solid-js/web";
import { $$registry as _$$registry, $$component as _$$component, $$refresh as _$$refresh } from "/@solid-refresh";
import {Icon} from './icon';
import {format} from './format';
const _REGISTRY = _$$registry();
const SIZES = {big: 2};
export const Row = _$$component(_REGISTRY, "Row", (props) => [format(SIZES.big), _$createComponent(Icon, {})]);
Row.Title = () => _$createComponent(Icon, {});
`;
    const out: string = transformForHot(source, served, {lang: 'tsx'})!;
    expect(out).toContain('(props, __hotSelf) => [format(SIZES.big), __hotCreate(__hotSelf, Icon, {})]');
    expect(out).toContain('Row.Title = _$$component(_REGISTRY, "Row.Title", (__hotProps, __hotSelf) => __hotCreate(__hotSelf, Icon, {}));');
    const codes = JSON.parse(out.match(/__hotUpdate\(__hotUrl, _REGISTRY, (\{.*?\}), \(\)/)![1]);
    expect(codes.Row[1]).toEqual(['Icon', 'SIZES', 'format']);
    expect(codes['Row.Title'][1]).toEqual(['Icon']);
    const edited: string = transformForHot(source.replace('big: 2', 'big: 3'), served, {lang: 'tsx'})!;
    const editedCodes = JSON.parse(edited.match(/__hotUpdate\(__hotUrl, _REGISTRY, (\{.*?\}), \(\)/)![1]);
    expect(editedCodes.Row[0]).not.toBe(codes.Row[0]);
    expect(editedCodes['Row.Title'][0]).toBe(codes['Row.Title'][0]);
  });

  it('tells a popup how to open again: by the call its content was written in, a function inside it included', () => {
    const out = transform(`
import PopupElement from '@components/popups/indexTsx';
import {createPopup} from '../indexTsx';
export function showDelete(peerId: number) { function open(id: number) { createPopup(() => id); } open(peerId); }
export const showPick = async({peerId}: {peerId: number}, ...rest: number[]) => { await 1; createPopup(() => peerId + rest.length); };
export const showOne = (id: number) => createPopup(() => id);
export class Menu { open() { createPopup(() => 1); } }
`);
    expect(out).toContain('const __hotOpener = __hotOpening(__hotUrl + "#showDelete", () => showDelete.apply(this, arguments)); if(__hotOpener.isCaller) return __hotOpener.result;');
    expect(out).toContain('createPopup(() => id, __hotOpener);');
    expect(out).toContain('async (__hotArg0, ...__hotRest) => {');
    expect(out).toContain('__hotOpening(__hotUrl + "#showPick", () => showPick.apply(undefined, [__hotArg0, ...__hotRest])); if(__hotOpener.isCaller) return __hotOpener.result;var { peerId } = __hotArg0;var [...rest] = __hotRest;{');
    expect(out).toContain('createPopup(() => peerId + rest.length, __hotOpener);');
    expect(out).toContain('return (createPopup(() => id, __hotOpener));}');
    expect(out).toContain('createPopup(() => 1);');
  });

  it('tells what opens without a popup, or by another function that opens, how to open again too', () => {
    const code = `
import {hotReopen} from '@helpers/hotModule';
import showPickUserPopup from './pickUser';
export function showTip(text: string) { const forget = import.meta.hot && hotReopen(import.meta.hot, () => {}, undefined); return () => forget?.(); }
export function showPickCountry() { return showPickUserPopup({}); }
export function save() { showPickUserPopup({}); }
`;
    const out = transform(code);
    expect(out).toMatch(/hotReopen\(import\.meta\.hot, \(\) => \{\s*\}, (undefined|void 0), __hotOpener\)/);
    expect(out).toContain('__hotOpening(__hotUrl + "#showTip"');
    expect(out).toContain('__hotWithin(__hotOpener, showPickUserPopup)({})');
    expect(out).toContain('__hotOpening(__hotUrl + "#showPickCountry"');
    expect(out).not.toContain('__hotOpening(__hotUrl + "#save"');
  });

  it('keeps what a call returns when it both makes and opens something', () => {
    const out = transform(`import {createPaymentPopup} from './payment';\nexport default async function showPay(options: {}) { const popup = await createPaymentPopup(options); return popup; }\nif(import.meta.hot) import.meta.hot.accept();\n`);
    expect(out).toContain('__hotWithin(__hotOpener, createPaymentPopup)(options)');
    expect(out).not.toMatch(/__hotWithin\(__hotOpener, __hotMade/);
  });

  it('notes the element a method fills with components, for an edit of the method', () => {
    const source = `import {render} from 'solid-js/web';\nexport class Tab { container: HTMLElement; init(content: () => HTMLElement) { return render(content, this.container); } }\n`;
    expect(transform(source)).toMatch(/render\(content, __hotMade\("class:" \+ __hotUrl \+ "#Tab\.init", this\.container\)\)/);
  });

  it('counts what a function called where it is written calls', () => {
    const hashOf = (value: number) => transform(`const make = () => ${value};\nexport const state = new Map([['a', (() => make())()]]);\n`).match(/make\(\)\)\(\)\]\]\)\), "([^"]+)"\)/)![1];
    expect(hashOf(1)).not.toBe(hashOf(2));
  });

  it('says of an opener the function named like a component that it calls', () => {
    const source = `import {createPopup} from '@components/popups/indexTsx';\nfunction StarsField(props: {}) { return new Map(); }\nexport default function showPaid() { createPopup(() => StarsField({}) as any); }\n`;
    const served = `import {createPopup} from '@components/popups/indexTsx';\nconst StarsField = _$$component(_REGISTRY, "StarsField", (props) => new Map());\nexport default function showPaid() { createPopup(() => StarsField({})); }\n`;
    const out = transform(source, served);
    expect(out).toMatch(/\{"showPaid":\["[^"]+",\["createPopup","StarsField"\],2/);
    // the opener is the popup's, not what is made in it
    expect(out).toContain('StarsField({})), __hotOpener)');
  });

  it('says so for an opener that is one expression too, with what it makes or opens in it', () => {
    for(const body of ['showBar(x)', '{showBar(x)}', 'createRow(showBar(x))', 'showBar(createRow(x)).then(() => x)']) {
      const source = `const createRow = (x: unknown) => document.createElement('div');\nexport const showFoo = (x: string) => ${body};\nif(import.meta.hot) import.meta.hot.accept();\n`;
      const out = transform(`import showBar from './bar';\n` + source);
      expect(() => transformSync(out, {loader: 'js'}), body).not.toThrow();
      expect(out).toContain('__hotWithin(__hotOpener, showBar)');
      expect(out).toMatch(/=> (__hotMade\([^,]*, )?\{if\(__hotNext\?\.showFoo\)/);
    }
  });

  it('leaves out of what it compares the imports a type alone used', () => {
    const out = transform(`
import {Foo, render} from './foo';
const holder = new Map<string, Foo>([['a', render()]]);
`);
    expect(out).toMatch(/__hotKeep\(__hotUrl, "holder", .*, \(\) => \(\{"\(\)\(\)render": render\}\)\)/);
    expect(out).not.toMatch(/\[Foo/);
  });

  it('keeps the lines where they were', () => {
    const source = `const label = 'Привет 👋';
const cache = new Map();
let count = 0;
export function inc() { return ++count; }
export class A { run() { return cache; } }
`;
    const served = compile(source);
    const out = transform(source, served);
    expect(out.split('\n').length).toBe(served.split('\n').length + 1);
    expect(out.split('\n')[0]).toContain('const label = "Привет 👋";');
    expect(out.split('\n')[1]).toMatch(/const cache = .*__hotKeep\(__hotUrl, "cache", \(\) => \(new Map\(\)\)/);
  });

  it('leaves a top-level await where it is', () => {
    const out = transform('const data = await fetch("/x");\nexport {data};');
    expect(out).not.toContain('__hotKeep(');
  });

  it('counts the statements of a module that keeps nothing', () => {
    expect(transform('export const LIMIT = 1;')).toContain('__hotStatements(__hotUrl, 0);');
  });

  it('keeps no other name for a table, and keeps a table changed through one', () => {
    const out = transform(`
const MESSAGE_ITEMS = {views: 'Views'};
const STORY_ITEMS = MESSAGE_ITEMS;
const Versions: {[v: string]: {[e: string]: number}} = {'': {}, '14': {a: 1}};
const Emoji = Versions[''];
Object.assign(Emoji, Versions['14']);
export function read() { return [STORY_ITEMS, Emoji]; }
`);
    expect(out).toContain('const STORY_ITEMS = MESSAGE_ITEMS;');
    expect(out).toContain('const MESSAGE_ITEMS = { views: "Views" };');
    expect(out).toContain('const Emoji = Versions[""];');
    expect(out).toMatch(/const Versions = __hotKeep\(__hotUrl, "Versions"/);
  });

  it('calls a function in a cell without the cell for a receiver', () => {
    const out = transform('let callback = function() { return this; };\nexport function run() { return [callback(), callback?.(), String.raw`${1}`]; }\nexport function tag() { return callback`x`; }\n');
    expect(out).toContain('(0, __hotLet$callback.v)()');
    expect(out).toContain('(0, __hotLet$callback.v)?.()');
    expect(out).toContain('(0, __hotLet$callback.v)`x`');
    const body = '"use strict";' + out.replace(/^import .*?;const __hotUrl = import\.meta\.url;/, '').replace(/^export /gm, '') + '\nreturn run();';
    expect(new Function('__hotKeep', '__hotClasses', '__hotExports', '__hotFunctions', '__hotNamespaces', '__hotStatement', '__hotStatements', '__hotBegin', '__hotUrl', body)(keepValue, keepClasses, keepExports, keepFunctions, keepNamespaces, keepStatement, endStatements, beginEvaluation, '/src/cell-callee.ts')[0]).toBeUndefined();
  });

  it('makes a let a function uses a cell, through every use, and leaves the others', () => {
    const out = transform(`
let count = 0, other = 1;
let local = 1;
local = 2;
let pair: number;
export function inc() { return ++count; }
export function read() { return {count, other}; }
export function assign(o: {count: number, pair: number}) { ({count, pair} = o); [count] = [o.count]; }
export let exported = 1;
export function bump() { exported++; }
`);
    expect(out).toContain('let __hotLet$count = __hotKeep(__hotUrl, "let count", () => ({v: (0)})');
    expect(out).toContain('++__hotLet$count.v');
    expect(out).toContain('{ count: __hotLet$count.v, other: __hotLet$other.v }');
    expect(out).toContain('({ count: __hotLet$count.v, pair: __hotLet$pair.v } = o)');
    expect(out).toContain('[__hotLet$count.v] = [o.count]');
    expect(out).toContain('let __hotLet$pair = __hotKeep(__hotUrl, "let pair", () => ({v: undefined})');
    const shadowed = 'let count = 0;\nexport function inc() { return ++count; }\nexport function shadow(count) { return count; }\n';
    expect(transform(shadowed, shadowed)).toContain('__hotNext.shadow.apply(this, arguments); return count; }');
    expect(out).toContain('let local = 1;');
    expect(out).toContain('let exported = 1;');
  });

  it('leaves a destructuring let alone, its uses too, and keeps a default in a destructured assignment', () => {
    const destructured = transform('let {x} = {x: 1};\nexport function read() { return x; }\n');
    expect(destructured).not.toContain('__hotLet$x');
    const defaulted = transform('let count = 0;\nexport function reset(v: {count?: number}) { ({count = 3} = v); }\n');
    expect(defaulted).toContain('({ count: __hotLet$count.v = 3 } = v)');
    expect(() => new Function(defaulted.replace(/^import .*?;const __hotUrl = import\.meta\.url;/, '').replace(/^export /gm, ''))).not.toThrow();
  });

  it('checks what a self-accepting module hands on of other modules', () => {
    const out = transform(`
export {getGiftAssetName, default as Gift} from './gift';
export * from './stars';
export * as ton from './ton';
export type {Something} from './types';
export const local = () => 1;
if(import.meta.hot) import.meta.hot.accept();
`);
    const check = out.match(/__hotExports\(__hotUrl, \(\) => \(\{(.*)\}\), /)![1];
    expect(check).toContain('"Gift": default2');
    expect(check).toContain('getGiftAssetName');
    expect(check).toContain('ton');
    expect(check).toContain('"*./stars": __hotReexport$0');
    expect(out).toContain('import * as __hotReexport$0 from "./stars";');
    expect(out).not.toContain('"./types"');
    const written = 'export {getGiftAssetName} from "./gift";\nexport * as ton from "./ton";\nif(import.meta.hot) import.meta.hot.accept();\n';
    const kept = transform(written, written);
    expect(kept).toContain('import * as __hotReexport$0 from "./gift";');
    expect(kept).toContain('__hotExports(__hotUrl, () => ({"getGiftAssetName": __hotReexport$0["getGiftAssetName"], "ton": __hotReexport$1}), ');
  });

  it('tells the registry what each method reads of the module', () => {
    const out = transform(`
import {getDefaultOptions} from './options';
function local() { return 1; }
export class Topbar {
  createSubmenu() { return getDefaultOptions() + local(); }
  plain() { return 1; }
}
`);
    const match = out.match(/__hotClasses\(__hotUrl, \{Topbar\}, \{\}, undefined, undefined, (\{.*?\}\}), \(\) => \(\{getDefaultOptions\}\), undefined, undefined, \{"Topbar":\["[^"]+",\["getDefaultOptions"\]\]\}, \{"Topbar":\[.*\]\}\);/);
    expect(match).not.toBeNull();
    const methods = JSON.parse(match![1]);
    expect(Object.keys(methods.Topbar)).toEqual(['createSubmenu']);
    expect(methods.Topbar.createSubmenu[1]).toEqual(['getDefaultOptions']);
  });

  it('tells the registry the methods a class calls as it makes an instance', () => {
    const out = transform(`
export class Tab {
  element = this.make();
  constructor(el: HTMLElement) {
    this._constructor();
    el.addEventListener('click', () => this.later());
  }
  make() { return 1; }
  _constructor() {}
  later() {}
}
`);
    expect(out).toMatch(/__hotClasses\(__hotUrl, \{Tab\}, \{\}, undefined, \{"Tab":\["(make","_constructor|_constructor","make)"\]\}, undefined, undefined, undefined, undefined, /);
  });

  it('keeps a static field that does something as it is made, as served or in a static block', () => {
    const source = `
export class Store {
  static storage = new Map<string, number>();
  static flag = false;
  static run = () => 1;
}
`;
    const out = transform(source);
    expect(out).toMatch(/static storage = (\/\* @__PURE__ \*\/ )?__hotKeep\(__hotUrl, "Store\.storage", \(\) => \(new Map\(\)\)/);
    expect(out).toContain('static flag = false;');
    // The compiler lowers a static field to an assignment in a static block when define semantics are off.
    const blocks = 'export class Store {\n  static {\n    this.storage = new Map();\n  }\n  static {\n    this.flag = false;\n  }\n}\n';
    const fromBlocks = transform(source, blocks);
    expect(fromBlocks).toMatch(/this\.storage = __hotKeep\(__hotUrl, "Store\.storage", \(\) => \(new Map\(\)\)/);
    expect(fromBlocks).toContain('this.flag = false;');
  });

  it('has every dynamic import load what the latest run names', async() => {
    const out = transform(`
export const Tab = scaffold({title: 'Privacy', getComponentModule: () => import('./privacy')});
export class Topbar { onFilters = () => import(\`./filters\`).then((module) => module.default); open() { return import('./privacy'); } }
declare function scaffold(options: object): object;
`);
    expect(out).toContain('__hotBegin(__hotUrl);__hotImports(__hotUrl, {"./privacy": () => import("./privacy"), "./filters": () => import("./filters")});');
    expect(out).toContain('getComponentModule: () => __hotImport(__hotUrl, "./privacy")');
    expect(out).toContain('onFilters = () => __hotImport(__hotUrl, "./filters").then(');
    expect(out).toContain('return __hotImport(__hotUrl, "./privacy");');

    const module = `/src/transform-test-${++modules}.ts`;
    const loads: string[] = [];
    const open = () => latestImport(`${module}?t=1`, './privacy');
    for(const stamp of ['1', '2']) {
      keepImports(`${module}?t=${stamp}`, {'./privacy': async() => loads.push(stamp)});
      await open();
    }
    expect(loads).toEqual(['1', '2']);
  });

  it('runs a factory that takes the update itself again', () => {
    const out = transform(`
import defineSolidElement from '@lib/solidjs/defineSolidElement';
const Spinner = defineSolidElement({name: 'tweb-spinner', component: () => 1});
export default Spinner;
`);
    expect(out).toContain('const Spinner = defineSolidElement(');
    expect(out).not.toContain('__hotKeep(__hotUrl, "Spinner"');
  });

  it('does not keep what the module hands itself over through import.meta.hot.data', () => {
    const out = transform('const previous = import.meta.hot?.data?.store;\nexport const store = previous ?? new Map();\n');
    expect(out).not.toContain('"previous"');
  });

  it('registers the classes with what they hold, and a self-accepting module\'s exports', () => {
    const version = (helper: string, method: string) => transform(`
function helper() { return ${helper}; }
function unrelated() { return 1; }
function onEvent() { return 1; }
function createAudio() { return {}; }
export class A {
  size = helper();
  onClick = () => onEvent();
  audio: object;
  construct() { this.audio = createAudio(); unrelated(); }
  run() { return ${method}; }
}
export const format = () => 1;
if(import.meta.hot) import.meta.hot.accept();
`);
    const hashOf = (out: string) => JSON.parse(out.match(/__hotClasses\(__hotUrl, \{A\}, (\{[^}]*\})/)![1]);
    const base = version('1', '1');
    expect(base).toContain('__hotExports(__hotUrl, () => ({A, format}), ');
    expect(hashOf(version('1', '2'))).toEqual(hashOf(base));
    expect(Object.keys(hashOf(base))).toEqual(['createAudio', 'helper']);
    expect(hashOf(version('2', '1')).helper).not.toBe(hashOf(base).helper);
  });
});

describe('the hot transform, run twice as a hot update does', () => {
  it('shares state and a let with the previous evaluation', async() => {
    const run = evaluator();
    const source = `
const cache = new Map<string, number>();
let count = 0;
function inc() { return ++count; }
globalThis.__out = {cache, inc, read: () => count};
`;
    const first = run(source);
    first.cache.set('a', 1);
    first.inc();
    first.inc();
    const second = run(source);
    expect(second.cache).toBe(first.cache);
    expect(second.inc()).toBe(3);
    expect(first.inc()).toBe(4);
    expect(second.read()).toBe(4);
    await settled();
    expect(reloaded).toEqual([]);
  });

  it('reloads for what an arrow function kept state was made by calls', async() => {
    const source = (value: number) => `
const helper = () => ${value};
const make = () => helper();
const state = new Map([['value', make()]]);
globalThis.__out = {state};
`;
    const run = evaluator();
    run(source(1));
    run(source(2));
    await settled();
    expect(reloaded).toEqual(['state: the code that made it changed']);
  });

  it('reloads for a function called in a callback that ran as kept state was made', async() => {
    const source = (premium: number, later: number) => `
const createRoot = (run: () => unknown) => run();
const onEvent = (run: () => unknown) => {};
function usePremium() { const value = ${premium}; return () => value; }
function onLater() { return ${later}; }
const isAvailable = createRoot(() => { const premium = usePremium(); onEvent(() => onLater()); return new Map([['premium', premium]]); });
globalThis.__out = {isAvailable};
`;
    const run = evaluator();
    run(source(1, 1));
    run(source(1, 2));
    await settled();
    expect(reloaded).toEqual([]);
    run(source(2, 2));
    await settled();
    expect(reloaded).toEqual(['isAvailable: the code that made it changed']);
  });

  it('patches the live instances, and reloads for what they cannot take', async() => {
    const run = evaluator();
    const version = (value: number, field = 1, helper = 1) => `
function helper() { return ${helper}; }
class A {
  field = ${field};
  onClick = () => helper();
  get() { return ${value}; }
}
globalThis.__out = {A};
`;
    const {A} = run(version(1));
    const live = new A();
    run(version(2));
    expect(live.get()).toBe(2);
    await settled();
    expect(reloaded).toEqual([]);
    run(version(2, 2));
    expect(reloaded.length).toBe(1);
    expect(reloaded[0]).toMatch(/field initializer/);

    const again = evaluator();
    const kept = new (again(version(1)).A)();
    again(version(1, 1, 2));
    await settled();
    expect(reloaded.length).toBe(1);
    expect(kept.onClick()).toBe(2);
  });

  it('takes a changed function a handler in a field calls, and reloads for one the constructor runs through such a field', async() => {
    const source = (later: number, now: number) => `
function onLater() { return ${later}; }
function makeNow() { return ${now}; }
class A {
  size: number;
  onClick = (() => onLater()) as () => number;
  make = () => makeNow();
  constructor() { this.size = this.make(); }
}
globalThis.__out = {A};
`;
    const run = evaluator();
    const live = new (run(source(1, 1)).A)();
    run(source(2, 1));
    await settled();
    expect(reloaded).toEqual([]);
    expect(live.onClick()).toBe(2);
    run(source(2, 2));
    await settled();
    expect(reloaded.length).toBe(1);
    expect(reloaded[0]).toMatch(/^makeNow changed/);
  });

  it('has what holds a function of the previous evaluation call the edited one, its local helpers too, with no reload', async() => {
    const run = evaluator();
    const version = (value: number) => `
function helper() { return ${value}; }
export function format() { return helper(); }
globalThis.__out = {format};
if(import.meta.hot) import.meta.hot.accept();
`;
    const {format} = run(version(1));
    run(version(1));
    await settled();
    takeChangedCode();
    run(version(2));
    await settled();
    expect(format()).toBe(2);
    expect(reloaded).toEqual([]);
    expect(invalidated).toEqual([]);
    expect([...takeChangedCode()].map((key) => key.split('#')[1]).sort()).toEqual(['format', 'helper']);
  });

  it('passes calls on with their arguments and `this`, whatever the kind of function', () => {
    const run = evaluator();
    const source = (mark: string) => `
function greet(this: any, name: string) { return '${mark}' + this.prefix + name; }
const sum = (a: number, b = 2, ...rest: number[]) => a + b + rest.length + ${mark === 'a' ? 0 : 100};
const pick = ({x}: {x: number}, [y]: string[] = ['']) => x + y + '${mark}';
async function load(id: number) { return id + '${mark}'; }
function* count() { yield '${mark}'; }
function Point(this: any) { this.mark = '${mark}'; }
const make = () => new (Point as any)();
globalThis.__out = {greet, sum, pick, load, count, make};
`;
    const first = run(source('a'));
    run(source('b'));
    expect(first.greet.call({prefix: '-'}, 'x')).toBe('b-x');
    expect(first.sum(1)).toBe(103);
    expect(first.sum(1, 1, 5, 5)).toBe(104);
    expect(first.pick({x: 1})).toBe('1b');
    // a generator and a constructor are not called as a function
    expect([...first.count()]).toEqual(['a']);
    expect(first.make().mark).toBe('b');
    return expect(first.load(1)).resolves.toBe('1b');
  });

  it('keeps the names of a function\'s body out of what its parameters are by default', () => {
    const run = evaluator();
    const source = (mark: string) => `
const fallback = '${mark}';
function read(x = fallback, {y} = {y: fallback}) { const fallback = 'own'; return x + y + fallback; }
globalThis.__out = {read};
`;
    const first = run(source('a'));
    expect(first.read()).toBe('aaown');
    run(source('b'));
    expect(first.read('x')).toBe('xbown');
  });

  it('leaves an optional call of what opens as it is when there is nothing to call', () => {
    const out = transform(`import {createPopup} from '@components/popups/indexTsx';\nexport function showWallet({openWallet}: {openWallet?: () => void}) { createPopup(() => 1); openWallet?.(); openWallet(); }\n`);
    expect(out).toContain('openWallet?.()');
    expect(out).toContain('__hotWithin(__hotOpener, openWallet)()');
  });

  it('tells a table whose function reads a changed value from the previous one', async() => {
    const source = (label: string, helper = 1) => `
const label = '${label}';
function helper() { return ${helper}; }
export const row = {title: () => label + helper()};
if(import.meta.hot) import.meta.hot.accept();
`;
    const run = evaluator();
    run(source('a'));
    run(source('a', 2));
    await settled();
    // the function passes its calls on
    expect(invalidated).toEqual([]);
    run(source('b', 2));
    await settled();
    expect(invalidated[0]).toMatch(/^row changed/);
  });

  it('tells of a function that is gone or renamed, and of a method whose helper changed, as of changed code', async() => {
    const source = (name: string, items: string) => `
function ${name}() { return 1; }
function getItems() { return ${items}; }
export function append() { return ${name}(); }
export class Tab { build() { return getItems(); } close() {} }
if(import.meta.hot) import.meta.hot.accept();
`;
    const changedBy = async(run: () => void) => {
      takeChangedCode();
      run();
      await settled();
      return [...takeChangedCode()].map((key) => key.split('#')[1]).sort();
    };
    const run = evaluator();
    run(source('badge', '[1]'));
    await settled();
    expect(await changedBy(() => run(source('label', '[1]')))).toEqual(['append', 'badge']);
    expect(await changedBy(() => run(source('label', '[2]')))).toEqual(['Tab', 'Tab.build', 'getItems']);
    expect(reloaded).toEqual([]);
  });

  it('takes a table whose functions call one another, and a function of the module', () => {
    const out = transform('function label() { return 1; }\nexport const row = {title: () => label(), text: (): number => row.title()};\n');
    expect(out.match(/__hotSource\(/g)).toHaveLength(2);
  });

  it('counts for what a method made the methods it calls as it runs, not those a handler of it calls later', async() => {
    const source = (title: string, onClick: string) => `
export class Tab {
  init() { [1].map(() => this.title()); return () => this.onClick(); }
  title() { return '${title}'; }
  onClick() { return '${onClick}'; }
}
if(import.meta.hot) import.meta.hot.accept();
`;
    const run = evaluator();
    const isReached = async(title: string, onClick: string) => {
      takeChangedCode();
      run(source(title, onClick));
      await settled();
      const changed = takeChangedCode();
      return reachesFunction([...changed].find((key) => key.endsWith('#Tab'))! + '.init', changed, 1);
    };
    run(source('a', 'a'));
    expect(await isReached('a', 'b')).toBe(false);
    expect(await isReached('b', 'b')).toBe(true);
  });

  it('keeps no earlier evaluation for its calls to be passed on', () => {
    const url = '/src/forwarded-once.ts';
    const evaluate = (value: number) => {
      let next: Record<string, Function> | undefined;
      let calls = 0;
      const read = (): number => next?.read ? next.read() : value;
      keepFunctions(url, () => ({read}), {read: [String(value), [], 1]}, undefined, (latest) => (next = latest, ++calls));
      return {read, calls: () => calls};
    };
    const first = evaluate(1), second = evaluate(2);
    evaluate(3);
    expect(first.read()).toBe(3);
    expect(second.read()).toBe(3);
    expect(first.calls()).toBe(1);
  });

  it('takes no updates of its own when it may listen to something each time it runs', () => {
    const accepts = (source: string) => transformForHot(source, compile(source), {lang: 'ts', accepts: true})!.includes('import.meta.hot.accept()');
    expect(accepts('import {bindSomething} from \'./bind\';\nbindSomething();\nexport const a = () => 1;\n')).toBe(false);
    expect(accepts('const bind = () => { document.addEventListener(\'click\', bind); };\nconst start = () => bind();\nstart();\nexport const a = () => 1;\n')).toBe(false);
    expect(accepts('let width = 0;\nfunction update() { width = innerWidth; }\nupdate();\nexport const a = () => width;\n')).toBe(true);
    expect(accepts('import {hotEffect} from \'@helpers/hotModule\';\nhotEffect(import.meta.hot, () => () => {});\nexport const a = () => 1;\n')).toBe(true);
  });

  it('reloads for a function kept state was made by, not for one it only calls later', async() => {
    const source = (made: number, later: number) => `
function make() { return ${made}; }
function onEvent() { return ${later}; }
const store = new Map<string, unknown>([['value', make()], ['listener', () => onEvent()]]);
globalThis.__out = {store};
`;
    const run = evaluator();
    const {store} = run(source(1, 1));
    run(source(1, 2));
    await settled();
    expect(reloaded).toEqual([]);
    expect(store.get('listener')()).toBe(2);
    run(source(2, 2));
    await settled();
    expect(reloaded).toEqual(['store: the code that made it changed']);
  });

  it('takes a changed constructor of a class whose work is made again with no reload: `new` of the earlier one makes the latest', async() => {
    const source = (size: number, other = 1) => `
class Base { base = ${other}; }
export class Row extends Base { size: number; constructor(public name: string) { super(); this.size = ${size}; } read() { return this.name + this.size; } }
class Plain { size = ${other}; }
const live = {row: new Row('a'), plain: new Plain()};
globalThis.__out = {Row, live};
if(import.meta.hot) hotHostsBy(import.meta.hot, '.row', Row);
`;
    const run = evaluator();
    const first = run(source(1));
    await settled();
    takeOutdatedClasses();
    run(source(2));
    await settled();
    expect(reloaded).toEqual([]);
    expect([...takeOutdatedClasses()].map((key) => key.split('#')[1])).toEqual(['Row']);
    expect([...takeChangedCode()].some((key) => key.endsWith('#Row.constructor'))).toBe(true);
    // made again by then: the same constructor is no change of what lives now
    run(source(2));
    await settled();
    expect([...takeOutdatedClasses()]).toEqual([]);
    const row = new first.Row('b');
    expect(row.read()).toBe('b2');
    expect(row).toBeInstanceOf(first.Row);
    // a class of the same module that nothing makes again
    run(source(2, 2));
    await settled();
    expect(reloaded[0]).toMatch(/^Plain: its constructor or a field initializer changed/);
  });

  it('reloads for a changed value that a class nothing makes again holds as well', async() => {
    const source = (width: number, height = 1) => `
const WIDTH = ${width}, HEIGHT = ${height};
export class Row { height = HEIGHT; }
export class Plain { width = WIDTH; }
if(import.meta.hot) hotHostsBy(import.meta.hot, '.row', Row);
`;
    const run = evaluator();
    run(source(1));
    run(source(1, 2));
    await settled();
    expect(reloaded).toEqual([]);
    run(source(2, 2));
    await settled();
    expect(reloaded[0]).toMatch(/^WIDTH changed/);
  });

  it('reloads for a changed base when not all that extend it are made again, and for a static field of one that is', async() => {
    const source = (threshold: number, pattern = 'a') => `
class Selection { threshold = ${threshold}; }
export class ChatSelection extends Selection { static PATTERN = /${pattern}/; }
export class SearchSelection extends Selection {}
globalThis.__out = {ChatSelection, SearchSelection};
if(import.meta.hot) hotHostsBy(import.meta.hot, '.chat', ChatSelection);
`;
    const run = evaluator();
    run(source(1));
    run(source(2));
    await settled();
    expect(reloaded[0]).toMatch(/^Selection: its constructor or a field initializer changed/);
    reloaded = [];
    const other = evaluator();
    other(source(1));
    other(source(1, 'b'));
    await settled();
    expect(reloaded).toEqual(['ChatSelection: a static field changed, and the class keeps the one it was first evaluated with']);
  });

  it('reloads for what a function that made kept state calls in another module, not for what it only holds', () => {
    const lib = '/src/calls-lib.ts', middle = '/src/calls-middle.ts', store = '/src/calls-store.ts';
    const toRgb = () => 1, later = () => 1, setNext = () => {};
    const presets = () => toRgb();
    const register = (rgb: string, last: string) => {
      takeChangedCode();
      keepFunctions(lib, () => ({toRgb, later}), {toRgb: [rgb, [], 1], later: [last, [], 1]}, undefined, setNext);
      return takeChangedCode();
    };
    register('1', '1');
    keepFunctions(middle, () => ({presets}), {presets: ['1', ['later', 'toRgb'], 1, ['toRgb']]}, () => ({later, toRgb}), setNext);
    keepValue(store, 'PRESET', () => presets(), 'code', () => ({'()()presets': presets}));
    expect(findMadeWith(register('1', '2'))).toBeUndefined();
    expect(findMadeWith(register('2', '2'))?.reason).toBe('PRESET: presets, which it was made with, changed');
  });

  it('takes a function for changed when an import it reads has another value', async() => {
    const url = '/src/reads-color.ts', paint = () => {}, other = () => {};
    const register = (COLOR: string) => keepFunctions(url, () => ({paint, other}), {paint: ['same', ['COLOR'], 1], other: ['same', [], 1]}, () => ({COLOR}), () => {});
    register('red');
    register('red');
    await settled();
    expect([...takeChangedCode()]).toEqual([]);
    register('blue');
    await settled();
    expect([...takeChangedCode()]).toEqual([url + '#paint']);
  });

  it('says a changed static method or accessor of a class by its name', async() => {
    const source = (value: number) => `class Lock { static lock() { return ${value}; } get icon() { return ${value}; } open() { return 1; } }\nglobalThis.__out = {Lock};`;
    const run = evaluator();
    run(source(1));
    takeChangedCode();
    run(source(2));
    await settled();
    expect([...takeChangedCode()].map((key) => key.split('#')[1]).filter((key) => key.includes('.')).sort()).toEqual(['Lock.icon', 'Lock.lock']);
    expect(reloaded).toEqual([]);
  });

  it('runs the importers again for a new export: one that imports all of the module holds an object without it', async() => {
    const run = evaluator();
    const source = (more: string) => `export const a = () => 1;\n${more}\nif(import.meta.hot) import.meta.hot.accept();\n`;
    run(source(''));
    run(source(''));
    await settled();
    expect(invalidated).toEqual([]);
    run(source('export const b = () => 2;'));
    await settled();
    expect(invalidated).toEqual(['b is new, and the modules importing all of it have the previous exports']);
  });

  it('finds the code an edit reaches, as far as asked', () => {
    const lib = '/src/reach-lib.ts', middle = '/src/reach-middle.ts';
    const leaf = () => 1, through = () => leaf();
    const setNext = () => {};
    keepFunctions(lib, () => ({leaf}), {leaf: ['1', [], 1]}, undefined, setNext);
    keepFunctions(middle, () => ({through}), {through: ['1', ['leaf'], 1]}, () => ({leaf}), setNext);
    takeChangedCode();
    keepFunctions(lib, () => ({leaf: () => 2}), {leaf: ['2', [], 1]}, undefined, setNext);
    const changed = takeChangedCode();
    expect([...changed]).toEqual([lib + '#leaf']);
    expect(reachesCode(() => ({through}), ['through'], changed, 1)).toBe(false);
    expect(reachesCode(() => ({through}), ['through'], changed, 2)).toBe(true);
    class Bubble { render() { return through(); } }
    class Other {}
    keepClasses('/src/reach-class.ts', {Bubble, Other}, {}, undefined, undefined, undefined, () => ({through}), undefined, undefined, {Bubble: ['1', ['through']], Other: ['1', []]});
    expect(reachesClass(Bubble, changed)).toBe(true);
    expect(reachesClass(Other, changed)).toBe(false);
  });

  it('finds the function that calls an edited one in a closure it made, and does not reload for it', async() => {
    const source = (order: number) => `
function orderOf() { return ${order}; }
const labelOf = () => orderOf() + '';
export function showList(render: (content: () => string) => void) { const Inner = () => labelOf(); render(() => Inner()); }
export function other() { return 1; }
`;
    const run = evaluator(), url = `/src/transform-test-${modules}.ts`;
    run(source(1));
    takeChangedCode();
    run(source(2));
    const changed = takeChangedCode();
    expect([...changed].map((key) => key.split('#')[1])).toContain('orderOf');
    expect(reachesFunction(url + '#showList', changed, 2)).toBe(true);
    expect(reachesFunction(url + '#other', changed, 2)).toBe(false);
    await settled();
    expect(reloaded).toEqual([]);
  });

  it('says what a default export with no name is, data included', () => {
    // as Vite serves it: esbuild would give it a name
    const served = (code: string) => {
      const source = `export default ${code};\nif(import.meta.hot) import.meta.hot.accept();\n`;
      return transform(source, source);
    };
    const out = served(`{color: 'red'}`);
    expect(out).toContain('const __hotDefault = {');
    expect(out).toContain('__hotExports(__hotUrl, () => ({"default": __hotDefault}), ');
    // state is kept, and has no other version to tell from
    expect(served('new Map()')).toContain('__hotExports(__hotUrl, () => ({}), ');
  });

  it('takes an edit of an import statement alone for one of the functions, classes and tables that read it', () => {
    const source = (specifier: string) => `import ${specifier};
export function makeHeader() { return theme; }
export class Header { theme() { return theme; } }
export namespace Headers { export const make = () => theme; }
export function other() { return 1; }
if(import.meta.hot) import.meta.hot.accept();
`;
    const infosOf = (specifier: string) => {
      const out = transform(source(specifier));
      return {
        functions: JSON.parse(out.match(/__hotFunctions\(__hotUrl, \(\) => \(\{[^}]*\}\), (\{.*?\]\})/)![1]),
        classes: out.match(/__hotClasses\(.*$/m)![0],
        tables: out.match(/__hotTables\(.*$/m)![0]
      };
    };
    const light = infosOf(`{light as theme} from './themes'`), same = infosOf(`{light as theme, night} from './themes'`);
    for(const edited of [`{dark as theme} from './themes'`, `{light as theme} from './skins'`, `theme from './themes'`]) {
      const next = infosOf(edited);
      expect(next.functions.makeHeader[0], edited).not.toBe(light.functions.makeHeader[0]);
      expect(next.functions.other[0], edited).toBe(light.functions.other[0]);
      expect(next.classes, edited).not.toBe(light.classes);
      expect(next.tables, edited).not.toBe(light.tables);
    }
    expect(same).toEqual(light);
  });

  it('follows a held function into the module it imports from', async() => {
    const inner = (value: number) => {
      const read = function read() {
        return value;
      };
      keepFunctions('/src/deep-inner.ts', () => ({read}), {read: [`read v${value}`, []]});
      return read;
    };
    const outer = (read: Function) => {
      const format = function format() {
        return read();
      };
      keepFunctions('/src/deep-outer.ts', () => ({format}), {format: ['format', ['read']]}, () => ({read}));
      return format;
    };
    const holder = '/src/deep-holder.ts';
    const first = outer(inner(1));
    keepValue(holder, 'store', () => ({}), 'code', () => ({format: first}));
    const same = outer(inner(1));
    keepValue(holder, 'store', () => ({}), 'code', () => ({format: same}));
    await settled();
    expect(reloaded).toEqual([]);
    const changed = outer(inner(2));
    keepValue(holder, 'store', () => ({}), 'code', () => ({format: changed}));
    await settled();
    expect(reloaded).toEqual(['store: format, which it was made with, changed']);
  });

  it('gives a function the same fingerprint whichever function of a cycle the walk starts from', () => {
    const a: Function = function a() {
      return b() + c();
    };
    const b: Function = function b() {
      return a();
    };
    const c: Function = function c() {
      return b();
    };
    keepFunctions('/src/cycle-order.ts', () => ({a, b, c}), {a: ['a', ['b', 'c']], b: ['b', ['a']], c: ['c', ['b']]}, () => ({a, b, c}));
    const inOrder = (fns: Function[]) => {
      const walk = {seen: new Set<object>(), memo: new Map<Function, string>(), data: new Map<object, string>()};
      return new Map(fns.map((fn) => [fn, fingerprint(fn, walk)]));
    };
    const forward = inOrder([a, b, c]);
    const backward = inOrder([c, b, a]);
    for(const fn of [a, b, c]) expect(forward.get(fn)).toBe(backward.get(fn));
  });

  it('compares functions that call each other the same whichever is walked first, and kept state by identity', async() => {
    const evaluation = () => {
      const registry = keepValue('/src/cycle.ts', 'registry', () => ({entries: [] as number[]}), 'code');
      const a: Function = function a() {
        return b();
      };
      const b: Function = function b() {
        return a() + registry.entries.length;
      };
      keepFunctions('/src/cycle.ts', () => ({a, b}), {a: ['a', ['b']], b: ['b', ['a', 'registry']]}, () => ({a, b, registry}));
      return {a, b, registry};
    };
    const first = evaluation();
    first.registry.entries.push(1);
    const holder = '/src/cycle-holder.ts';
    keepValue(holder, 'store', () => ({}), 'code', () => ({b: first.b, a: first.a}));
    const second = evaluation();
    second.registry.entries.push(2);
    keepValue(holder, 'store', () => ({}), 'code', () => ({b: second.b, a: second.a}));
    await settled();
    expect(reloaded).toEqual([]);
  });

  it('runs the importers again for the last export of a self-accepting module that an edit removed', async() => {
    const run = evaluator();
    run('export const SIZES = {inline: 14};\nif(import.meta.hot) import.meta.hot.accept();\nglobalThis.__out = {};');
    run('const SIZES = {inline: 14};\nif(import.meta.hot) import.meta.hot.accept();\nglobalThis.__out = {SIZES};');
    await settled();
    expect(invalidated).toEqual(['SIZES changed, and the modules importing it hold the previous one']);
  });

  it('reloads when a module with a namespace that holds state runs again, not for one of functions', async() => {
    const run = evaluator();
    const source = `
namespace Strings {
  export let lang = 'en';
  export function set(value: string) { lang = value; }
}
namespace Format {
  export const SIZES = [1, 2];
  export function bold(text: string) { return text; }
}
globalThis.__out = {Strings, Format};
`;
    const {Format} = run(source);
    await settled();
    expect(reloaded).toEqual([]);
    run(source.replace('return text;', 'return `*${text}`;'));
    expect(Format.bold('a')).toBe('*a');
    expect(reloaded).toEqual(['namespace Strings: its state cannot be kept, and live code holds the previous one']);
  });

  it('compares a regular expression a module makes again by what it says', async() => {
    const holder = '/src/regexp-holder.ts';
    keepValue(holder, 'store', () => ({}), 'code', () => ({SPACES: /\s+/g}));
    keepValue(holder, 'store', () => ({}), 'code', () => ({SPACES: /\s+/g}));
    await settled();
    expect(reloaded).toEqual([]);
    keepValue(holder, 'store', () => ({}), 'code', () => ({SPACES: /\s*/g}));
    await settled();
    expect(reloaded.length).toBe(1);
  });

  it('tells imports swapped under their names apart', async() => {
    const a: Function = function a() {
      return 1;
    };
    const b: Function = function b() {
      return 2;
    };
    keepFunctions('/src/swap-lib.ts', () => ({a, b}), {a: ['a', []], b: ['b', []]});
    const compute = (left: Function, right: Function) => {
      const fn = function compute() {
        return 0;
      };
      keepFunctions('/src/swap.ts', () => ({compute: fn}), {compute: ['compute', ['a', 'b']]}, () => ({a: left, b: right}));
      return fn;
    };
    const holder = '/src/swap-holder.ts';
    const first = compute(a, b);
    keepValue(holder, 'store', () => ({}), 'code', () => ({compute: first}));
    const swapped = compute(b, a);
    keepValue(holder, 'store', () => ({}), 'code', () => ({compute: swapped}));
    await settled();
    expect(reloaded).toEqual(['store: compute, which it was made with, changed']);
  });

  it('runs a statement that acts on kept state once, and reloads for one changed or added', async() => {
    const run = evaluator();
    const source = (extra = '') => `
let pending = {resolved: 0, resolve() { this.resolved++; }};
pending.resolve();
${extra}
function read() { return pending; }
globalThis.__out = {pending: read()};
`;
    const first = run(source());
    expect(first.pending.resolved).toBe(1);
    const second = run(source());
    expect(second.pending).toBe(first.pending);
    expect(first.pending.resolved).toBe(1);
    await settled();
    expect(reloaded).toEqual([]);
    run(source('pending.resolve();'));
    expect(reloaded).toEqual(['statement 1: a statement acting on kept state is new, and the state was made without it']);
  });

  it('keeps a setup in a block with the state, and reloads for an edit of it or its removal', async() => {
    const run = evaluator();
    const source = (guard: string, extra = 'pending.resolve();') => `
const SERVICE = new Set<string>(['message']);
if(${guard}) {
  SERVICE.add('phoneCall');
}
let pending = {resolved: 0, resolve() { this.resolved++; }};
${extra}
function read() { return [SERVICE, pending]; }
globalThis.__out = {read};
`;
    run(source('true'));
    run(source('true'));
    await settled();
    expect(reloaded).toEqual([]);
    run(source('false'));
    expect(reloaded).toEqual(['statement 0: a statement acting on kept state changed']);

    const again = evaluator();
    again(source('true'));
    again(source('true', ''));
    expect(reloaded[1]).toBe('a statement acting on kept state was removed, and its effect is in the state');
  });

  it('registers a default export with no name of its own, by what it reaches', () => {
    const written = 'const LIMIT = 3;\nexport default function() { return LIMIT; }\n';
    const out = transform(written, written);
    expect(out).toContain('export default function __hotDefault(');
    expect(out).toMatch(/__hotFunctions\(__hotUrl, \(\) => \(\{__hotDefault\}\), \{"__hotDefault":\["[^"]+",\["LIMIT"\],1\]\}/);
    const arrow = transform('export default () => 1;\n', 'export default () => 1;\n');
    expect(arrow).toContain('const __hotDefault = (...__hotRest) => __hotNext?.__hotDefault ? __hotNext.__hotDefault.apply(undefined, [...__hotRest]) : (1);export default __hotDefault;');
  });

  it('follows the functions of a table into what they call', async() => {
    const run = evaluator();
    const source = (value: number) => `
function helper() { return ${value}; }
const callbacks = {run: () => helper()};
const kept = new Map([['value', callbacks.run()]]);
globalThis.__out = {kept};
`;
    run(source(1));
    run(source(2));
    expect(reloaded).toEqual(['kept: the code that made it changed']);
  });

  it('keeps a table a kept statement changes through another name', async() => {
    const run = evaluator();
    const source = `
const LANGUAGES: {[key: string]: string[]} = {JavaScript: ['js'], Python: ['py']};
const ALIASES: {[key: string]: string} = {};
for(const language in LANGUAGES) {
  const aliases = LANGUAGES[language];
  aliases.unshift(language.toLowerCase());
  for(const alias of aliases) ALIASES[alias] = language;
}
function read() { return [LANGUAGES, ALIASES]; }
globalThis.__out = {read};
`;
    const [languages] = run(source).read();
    expect(languages.JavaScript).toEqual(['javascript', 'js']);
    const [again] = run(source).read();
    expect(again).toBe(languages);
    await settled();
    expect(reloaded).toEqual([]);
  });

  it('wraps a method of a kept class once, not again on every run', async() => {
    const run = evaluator();
    const source = `
const Tab = makeTab();
function makeTab() { return class { init() { return 'init'; } }; }
const originalInit = Tab.prototype.init;
Tab.prototype.init = function() { return 'wrapped ' + originalInit.call(this); };
function read() { return new Tab().init(); }
globalThis.__out = {read};
`;
    expect(run(source).read()).toBe('wrapped init');
    expect(run(source).read()).toBe('wrapped init');
    await settled();
    expect(reloaded).toEqual([]);
  });

  it('reloads for kept state made with a static method of the module\'s own class, or with what that calls', async() => {
    const run = evaluator();
    const source = (value: number, other = 1) => `
function base() { return ${other}; }
class Factory { static make() { return {value: ${value} + base()}; } }
const state = Factory.make();
globalThis.__out = {state};
`;
    run(source(1));
    await settled();
    run(source(1));
    await settled();
    expect(reloaded).toEqual([]);
    run(source(2));
    await settled();
    expect([...new Set(reloaded)]).toEqual(['state: Factory, which it was made with, changed (its static methods)']);

    const again = evaluator();
    reloaded = [];
    again(source(1));
    await settled();
    again(source(1, 2));
    await settled();
    expect([...new Set(reloaded)]).toEqual(['state: Factory, which it was made with, changed (its static methods)']);
  });

  it('reloads for instances built with a static method of the module\'s own class, not for one their superclass has', async() => {
    const source = (cache: number, base: number) => `
class Cache { static make() { return ${cache}; } }
class Player { value = 0; constructor() { this.value = Cache.make(); } }
class Base { static helper() { return ${base}; } }
class Sub extends Base {}
const player = new Player();
const sub = new Sub();
globalThis.__out = {player, sub};
`;
    const run = evaluator();
    run(source(1, 1));
    await settled();
    run(source(1, 2));
    await settled();
    expect(reloaded).toEqual([]);
    run(source(2, 2));
    await settled();
    expect(reloaded[0]).toBe('Cache changed, and the live instances hold or were built with the previous one (its static methods)');
  });

  it('keeps a class with private members as it is when it runs again unchanged, and reloads once for a change of it or of what it reads', async() => {
    const source = (step: number, limit: number) => `
const LIMITS = {max: ${limit}};
class Attributes { #lines = 0; count() { this.#lines += ${step}; return Math.min(this.#lines, LIMITS.max); } }
class Named extends Attributes { name() { return 'named' + this.count(); } }
class Parser { attributes = null; constructor() { this.attributes = new Named(); } }
const parser = new Parser();
globalThis.__out = {parser};
`;
    for(const [step, limit, reason] of [[1, 5], [2, 5, /^Attributes: it has private members/], [1, 6, /^Attributes: it has private members/]] as const) {
      reloaded = [];
      const run = evaluator();
      const {parser} = run(source(1, 5));
      await settled();
      run(source(step, limit));
      await settled();
      if(reason) {
        expect(reloaded).toHaveLength(1);
        expect(reloaded[0]).toMatch(reason);
      } else {
        expect(reloaded).toEqual([]);
        expect(parser.attributes.name()).toBe('named1');
      }
    }
  });

  it('runs once what changes kept state through Object.assign or another name for it, and reloads for an edit of it', async() => {
    for(const [statement, edited] of [
      ['Object.assign(state, {a: 1, b: 1});', 'Object.assign(state, {a: 2});'],
      ['same.count = 1;', 'same.count = 2;']
    ]) {
      reloaded = [];
      const run = evaluator();
      const source = (line: string) => `const state: Record<string, number> = {};\nconst same = state;\n${line}\nglobalThis.__out = {state};`;
      const {state} = run(source(statement));
      const snapshot = {...state};
      expect(run(source(statement)).state).toBe(state);
      await settled();
      expect(reloaded).toEqual([]);
      run(source(edited));
      await settled();
      expect(reloaded).toEqual(['statement 0: a statement acting on kept state changed']);
      expect(state).toEqual(snapshot);
    }
  });

  it('reloads for what an instance keeps of a static factory the edit changed', async() => {
    const run = evaluator();
    const source = (size: number) => `
class Emoji { static create() { return {size: ${size}}; } }
class Reaction { emoji = null; render() { this.emoji = Emoji.create(); } }
const reaction = new Reaction();
function render() { reaction.render(); }
globalThis.__out = {reaction, render};
`;
    run(source(1)).render();
    await settled();
    run(source(2));
    await settled();
    expect(reloaded[0]).toBe('Emoji changed, and the live instances hold or were built with the previous one (its static methods)');
  });

  it('takes a changed method that the class only asks for before it calls it', async() => {
    const source = (text: string) => `
class Tab { done = false; open() { if(this.init && !this.done) this.init(); return this.init ? this.text : ''; } init() { this.text = '${text}'; } }
globalThis.__out = {tab: new Tab()};
`;
    const run = evaluator();
    const {tab} = run(source('one'));
    expect(tab.open()).toBe('one');
    await settled();
    run(source('two'));
    await settled();
    expect(reloaded).toEqual([]);
    expect(tab.open()).toBe('two');
  });

  it('reloads for the markup the live instances were built with, or that a method they hold makes', async() => {
    const source = `
class Section { form = ''; onRow = null; constructor() { this.form = ''; this.onRow = this.row.bind(this); } row() { return ''; } footer() { return ''; } }
const section = new Section();
globalThis.__out = {section};
`;
    // Solid hoists JSX markup, so changing only the markup can leave the constructor's emitted code identical.
    const served = (form: string, row: string, footer: string) => `var _tmpl$ = template(\`<form class=${form}>\`), _tmpl$2 = template(\`<div class=${row}>\`), _tmpl$3 = template(\`<p class=${footer}>\`);
function template(html) { return () => ({html}); }
class Section { form = ''; onRow = null; constructor() { this.form = _tmpl$(); this.onRow = this.row.bind(this); } row() { return _tmpl$2(); } footer() { return _tmpl$3(); } }
const section = new Section();
globalThis.__out = {section};
`;
    for(const [edit, expected] of [
      [['a', 'a', 'b'], undefined],
      [['b', 'a', 'a'], 'Section: the markup its constructor or a field initializer makes changed, which the live instances were built with'],
      [['a', 'b', 'a'], 'Section: the markup row makes changed, and it is held by the live instances or made them']
    ] as const) {
      reloaded = [];
      const run = evaluator();
      run(source, served('a', 'a', 'a'));
      await settled();
      const [form, row, footer] = edit;
      const {section} = run(source, served(form, row, footer));
      await settled();
      expect(reloaded[0]).toBe(expected);
      if(!expected) expect(section.footer().html).toBe('<p class=b>');
    }
  });

  it('hands on the call of an ordinary function before its own defaults, too', () => {
    const run = evaluator();
    const source = 'let id = 0;\nfunction next(x = ++id, {step}: {step: number} = {step: 1}, ...rest: number[]) { return [x + step, rest.length]; }\nglobalThis.__out = {next};';
    const {next} = run(source);
    expect(next(undefined, undefined, 1, 2)).toEqual([2, 2]);
    run(source);
    expect(next()).toEqual([3, 0]);
  });

  it('hands an earlier function\'s call on whole: before its own defaults, with arguments it does not know of', () => {
    const run = evaluator();
    const {sum, name, count, pick} = run(`const sum = (a = 1) => a;
const name = ({id}: {id: number}) => id;
const count = () => 0;
const pick = async(first: number, ...rest: number[]) => first;
globalThis.__out = {sum, name, count, pick};`);
    expect([sum.length, name.length, count.length, pick.length]).toEqual([0, 1, 0, 1]);
    expect([sum(), sum(5), name({id: 3})]).toEqual([1, 5, 3]);
    run(`const sum = (a = 2, b = 3) => a + b;
const name = ({id}: {id: number}, prefix = '#', suffix = '') => prefix + id + suffix;
const count = (...values: number[]) => values.length;
const pick = async(first: number, ...rest: number[]) => { return rest.length; };
globalThis.__out = {sum, name, count, pick};`);
    expect([sum(), sum(4, 5), name({id: 3}), name({id: 3}, '@', '!'), count(1, 2)]).toEqual([5, 9, '#3', '@3!', 2]);
    return expect(pick(1, 2, 3)).resolves.toBe(2);
  });

  it('moves the defaults of an arrow function with what was made of the lets in them', () => {
    const {read} = evaluator()('let value = 2;\nconst read = (a = value) => a;\nconst set = () => { value = 3; };\nset();\nglobalThis.__out = {read};');
    expect(read()).toBe(3);
    expect(read(1)).toBe(1);
  });

  it('takes white space in a string for code, and a function only held for no call of it', async() => {
    const source = (space: string) => `function join() { return 'a${space}b' + /a${space}b/.source + \`c${space}\`; }
globalThis.__out = {join};`;
    const run = evaluator();
    const {join} = run(source(' '));
    (globalThis as any).join = join;
    const withoutImport = (code: string) => code.replace(/^import \{ join \} from "\.\/join";/m, '');
    const made = (value: string) => evaluator()(`import {join} from "./join";\nconst held = ${value};\nglobalThis.__out = {held};`, undefined, withoutImport);
    made('new Map([["join", join]])');
    await settled();
    takeChangedCode();
    run(source('  '));
    const changed = takeChangedCode();
    expect(changed.size).toBe(1);
    expect(findMadeWith(changed)).toBeUndefined();
    made('String([1].map(join))');
    await settled();
    expect(findMadeWith(changed)?.reason).toBe('held: join, which it was made with, changed');
    delete (globalThis as any).join;
  });

  it('takes no edit of a comment or a line break for one of the code', async() => {
    const run = evaluator();
    const source = (comment: string, gap: string) => `class Row {
  size = 1; // ${comment}
  constructor() {${gap}this.size = 2;${gap}}
  read() { /* ${comment} */ return 1; }
}
const row = new Row();
function make() { // ${comment}
  return document.createElement('div');
}
globalThis.__out = {row, make};`;
    run(source('a', ' '));
    await settled();
    takeChangedCode();
    run(source('another one', '\n    '));
    await settled();
    expect(reloaded).toEqual([]);
    expect([...takeChangedCode()]).toEqual([]);
  });

  it('finds what was made once with a call of a function that changed, though its own module did not run', async() => {
    const run = evaluator();
    const source = (value: number) => `function privacyTab() { return () => ${value}; }
function other() { return ${value}; }
globalThis.__out = {privacyTab, other};`;
    const {privacyTab} = run(source(1));
    (globalThis as any).privacyTab = privacyTab;
    evaluator()('import {privacyTab} from "./privacyTab";\nconst Tab = privacyTab();\nglobalThis.__out = {Tab};', undefined, (code) => code.replace(/^import \{ privacyTab \} from "\.\/privacyTab";/m, ''));
    await settled();
    takeChangedCode();
    run(source(2));
    const changed = takeChangedCode();
    expect(findMadeWith(new Set([...changed].filter((key) => key.endsWith('#other'))))).toBeUndefined();
    expect(findMadeWith(changed)?.reason).toBe('Tab: privacyTab, which it was made with, changed');
    delete (globalThis as any).privacyTab;
  });

  it('does not take a class for changed when a bundle printed its code in another way', async() => {
    const source = (text: string, size = 1) => `
class Base { size = ${size}; static make() { return cancelEvent(1); } static pick = () => cancelEvent(4); }
class Row extends Base { onClick = this.click.bind(this); constructor() { super(); cancelEvent(0); } click() { return cancelEvent(2); } get name() { return cancelEvent('${text}'); } }
const row = new Row();
const table = {rows: [() => cancelEvent(3)]};
globalThis.__out = {Row, row, table};
`;
    const patched = (code: string) => code.replace(/cancelEvent\(/g, '(0, import_cancelEvent.default)(');
    const run = evaluator();
    const declare = 'const cancelEvent = (value) => value, import_cancelEvent = {default: cancelEvent};';
    const evaluate = (text: string, size: number, print: (code: string) => string) => run(source(text, size), undefined, (code) => print(code).replace('__hotBegin(__hotUrl);', (begin) => begin + declare));
    const {row} = evaluate('a', 1, (code) => code);
    await settled();
    evaluate('b', 1, patched);
    await settled();
    expect(reloaded).toEqual([]);
    expect(row.name).toBe('b');
    evaluate('b', 2, patched);
    await settled();
    expect(reloaded[0]).toMatch(/^Base: its constructor or a field initializer changed/);
  });

  it('says which methods of a class changed, by what they make too', async() => {
    const source = 'class Row {}\nglobalThis.__out = {Row};';
    const served = (markup: string, text: string) => `var _tmpl$ = template(\`<p class=${markup}>\`);
function template(html) { return () => ({html}); }
class Row { render() { return _tmpl$(); } read() { return '${text}'; } same() { return _tmpl$(); } onClick() { return 1; } }
globalThis.__out = {Row};
`;
    const run = evaluator();
    run(source, served('a', 'a'));
    await settled();
    takeChangedCode();
    run(source, served('a', 'b'));
    const members = () => [...takeChangedCode()].map((key) => key.split('#')[1]).filter((key) => key.includes('.')).sort();
    expect(members()).toEqual(['Row.read']);
    run(source, served('b', 'b'));
    expect(members()).toEqual(['Row.render', 'Row.same']);
  });

  it('reloads when the code that made kept state changed', () => {
    const run = evaluator();
    run('const cache = new Map<string, number>([["a", 1]]);\nglobalThis.__out = {cache};');
    run('const cache = new Map<string, number>([["a", 2]]);\nglobalThis.__out = {cache};');
    expect(reloaded).toEqual(['cache: the code that made it changed']);
  });
});

describe('the hot transform\'s source map', () => {
  it('maps what it moved along a line back to where it was', () => {
    const source = 'let count = 0;\nexport function next(callback: () => number) { return count + callback(); }\n';
    const served = compile(source);
    const {code, map} = transformForHotWithMap(source, served, {lang: 'ts', id: '/src/next.ts'})!;
    const at = (text: string) => {
      const lines = text.split('\n');
      const line = lines.findIndex((each) => each.includes('callback()'));
      return [line, lines[line].indexOf('callback()')];
    };
    const [line, column] = at(code);
    expect(code.split('\n')[line]).toContain('__hotLet$count.v');
    const entry = new SourceMap(JSON.parse(map!.toString())).findEntry(line, column) as {originalLine: number, originalColumn: number};
    expect([entry.originalLine, entry.originalColumn]).toEqual(at(served));
  });

  it('lays no map over a module whose own code it moves nowhere', () => {
    const source = 'import {read} from \'./read\';\nexport function next() { return read(); }\n';
    const served = compile(source);
    const {code, map} = transformForHotWithMap(source, served, {lang: 'ts', id: '/src/next.ts'})!;
    expect(map).toBeNull();
    const before = served.trimEnd().split('\n'), after = code.split('\n');
    expect(after[0].startsWith(before[0])).toBe(true);
    expect(after[0]).toContain('__hotBegin(__hotUrl);');
    expect(after.slice(1, before.length).map((line) => line.replace(/if\(__hotNext.*$/, ''))).toEqual(before.slice(1));
    expect(code).toContain('__hotFunctions(__hotUrl, () => ({next})');
  });

  it('starts a module that begins with code with the prelude, and maps that', () => {
    const source = 'const ready = true;\nexport function next() { return ready; }\n';
    const {code, map} = transformForHotWithMap(source, compile(source), {lang: 'ts', id: '/src/next.ts'})!;
    expect(code.startsWith('import {keepValue as __hotKeep')).toBe(true);
    const entry = new SourceMap(JSON.parse(map!.toString())).findEntry(0, code.indexOf('const ready')) as {originalLine: number, originalColumn: number};
    expect([entry.originalLine, entry.originalColumn]).toEqual([0, 0]);
  });
});

describe('the hot registry', () => {
  it('takes data that is in a Solid store for the data it was', () => {
    const make = () => ({limit: 1, [Symbol.for('own')]: 1});
    const stored = Object.defineProperty(make(), Symbol('solid-proxy'), {value: {}});
    expect(fingerprint(stored)).toBe(fingerprint(make()));
    expect(fingerprint({...make(), limit: 2})).not.toBe(fingerprint(make()));
    expect(fingerprint({...make(), [Symbol.for('own')]: 2})).not.toBe(fingerprint(make()));
  });

  it('imports nothing and never names import.meta.hot: worker code imports it, and Vite\'s client cannot run there', () => {
    const code = readFileSync('src/helpers/hotRegistry.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(code).not.toMatch(/^\s*import\s|\bimport\(|import\.meta\.hot/m);
  });
});
