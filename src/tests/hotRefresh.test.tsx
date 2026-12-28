// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createComponent, createEffect, createRoot, createSignal, JSX, onCleanup, onMount} from 'solid-js';
import {render} from 'solid-js/web';
import {$$component, $$create, $$registry, $$update} from '@helpers/hotRefresh';
import EventListenerBase from '@helpers/eventListenerBase';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {getCurrentHotHost, hotHost, HotHost, hotHostsBy, hotOpenedBy, hotOpening, hotPiece, hotReopen, hotWithin, renderHotOpened, rerenderHotHost, rerenderHotHosts} from '@helpers/hotModule';
import {keepClasses, keepFunctions, keepMade, setReloadHandler} from '@helpers/hotRegistry';
import {unwrapSolidElement, wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {getMiddleware} from '@helpers/middleware';
import flushTimers from './helpers/flushTimers';

// the dev server runs Solid's development build, which tells a component made by JSX from one called as a function. In a worker of its own
// (`jsdom`): in a shared one the files after it got a part of that build
vi.mock('solid-js', () => vi.importActual('../vendor/solid/dist/dev.js'));
vi.mock('solid-js/web', () => vi.importActual('../vendor/solid/web/dist/dev.js'));

type Components = Record<string, (props: any, self?: any) => unknown>;

let modules = 0;
/** One module across its evaluations: each takes the components as the served code would register them */
function createModule() {
  const url = `/src/hot-refresh-test-${++modules}.tsx`;
  let evaluation = 0;
  return {
    evaluate: <T extends Components>(components: T, codes?: Record<string, string>, values: Record<string, unknown> = {}) => {
      const registry = $$registry();
      const proxies = Object.fromEntries(Object.entries(components).map(([id, component]) => [id, $$component(registry, id, component)]));
      ++evaluation;
      $$update(
        url,
        registry,
        Object.fromEntries(Object.keys(components).map((id) => [id, [codes?.[id] ?? 'code ' + evaluation, Object.keys(values)]])),
        () => values
      );
      return proxies as {[key in keyof T]: any};
    }
  };
}

const RELOAD_SENDER = Symbol.for('tweb.hotReloadSender');
const sendReload = (globalThis as any)[RELOAD_SENDER];
const catchReloads = () => {
  const reasons: string[] = [];
  (globalThis as any)[RELOAD_SENDER] = (path: string, reason: string) => reasons.push(reason);
  return reasons;
};
const hot = {accept: () => {}, dispose: () => {}} as any;

// the update settles in one turn, the hosts it asks for are built in the next
const updated = () => flushTimers();

/** The code of the function that opened something changed */
const reopen = async(key: string) => {
  hotOpenedBy((code) => code === key).forEach(rerenderHotHost);
  await updated();
};

describe('hot updates of components', () => {
  let root: HTMLElement;
  let dispose: (() => void) | undefined;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    root.remove();
    setReloadHandler(undefined);
    (globalThis as any)[RELOAD_SENDER] = sendReload;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders a changed component where Solid put it', async() => {
    const module = createModule();
    const {Title} = module.evaluate({Title: () => <b>one</b>});
    dispose = render(() => <p><Title /></p>, root);
    module.evaluate({Title: () => <b>two</b>});
    await updated();
    expect(root.innerHTML).toBe('<p><b>two</b></p>');
  });

  it('tells of JSX put on the page as if it were an element, where there would be the text of a function', () => {
    const {Name} = createModule().evaluate({Name: () => <b>one</b>});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    dispose = render(() => {
      root.append((<Name />) as HTMLElement, unwrapSolidElement(<Name />) as HTMLElement);
      return undefined;
    }, document.createElement('div'));
    expect(root.innerHTML).toBe('<b>one</b>');
    expect(error.mock.calls).toEqual([['[hot] <Name> is used as an element: it needs unwrapSolidElement']]);
    error.mockRestore();
  });

  it('leaves alone a component whose code and values are the same', async() => {
    const module = createModule();
    const made = vi.fn();
    const Title = () => {
      made();
      return <b>one</b>;
    };
    const proxies = module.evaluate({Title}, {Title: 'same'}, {size: 1});
    dispose = render(() => <proxies.Title />, root);
    module.evaluate({Title}, {Title: 'same'}, {size: 1});
    await updated();
    expect(made).toHaveBeenCalledTimes(1);
    module.evaluate({Title}, {Title: 'same'}, {size: 2});
    await updated();
    expect(made).toHaveBeenCalledTimes(2);
  });

  it('gives a caller of the function an element, and replaces that element', async() => {
    const module = createModule();
    const {Badge} = module.evaluate({Badge: () => <i>one</i>});
    dispose = render(() => {
      const element = Badge({});
      expect(element).toBeInstanceOf(HTMLElement);
      return element;
    }, root);
    module.evaluate({Badge: () => <i>two</i>});
    await updated();
    expect(root.innerHTML).toBe('<i>two</i>');
  });

  it('gives a caller of the function an element when another component makes it, too', async() => {
    const module = createModule();
    const {Box, Menu} = module.evaluate({
      Box: (props: any) => <div class="one">{props.children}</div>,
      Menu: (props: any) => <Box>{props.children}</Box>
    }, {Menu: 'same'});
    let element!: Element;
    createRoot((dispose_) => {
      dispose = dispose_;
      root.append(element = Menu({children: 'text'}));
    });
    expect(element.classList.contains('one')).toBe(true);
    module.evaluate({
      Box: (props: any) => <div class="two">{props.children}</div>,
      Menu: (props: any) => <Box>{props.children}</Box>
    }, {Menu: 'same'});
    await updated();
    expect(root.innerHTML).toBe('<div class="two">text</div>');
  });

  it('replaces an element taken out of a component by hand, with what was changed on it from outside', async() => {
    const module = createModule();
    const {Row} = module.evaluate({Row: () => <div class="row wide">one</div>});
    const middleware = getMiddleware();
    const row = wrapSolidComponent(() => <Row />, middleware.get());
    row.classList.add('active');
    row.classList.remove('wide');
    row.dataset.id = '5';
    root.append(row);
    module.evaluate({Row: () => <div class="row wide">two</div>});
    await updated();
    expect(root.innerHTML).toBe('<div class="row active" data-id="5">two</div>');
    module.evaluate({Row: (): JSX.Element => null});
    await updated();
    expect(root.textContent).toBe('');
    module.evaluate({Row: () => <div class="row">three</div>});
    await updated();
    expect(root.textContent).toBe('three');
    middleware.destroy();
  });

  it('keeps what was changed from outside on an element that a component inside made', async() => {
    const module = createModule(), middleware = getMiddleware();
    const {Inner} = module.evaluate({Inner: () => <a>inner</a>});
    const outer = createModule();
    const {Outer} = outer.evaluate({Outer: () => <Inner />});
    const element = wrapSolidComponent(() => <Outer />, middleware.get());
    element.dataset.mid = '5';
    element.classList.add('active');
    root.append(element);
    for(const make of [() => [<Inner />][0], () => [<Inner />, null][0]]) {
      outer.evaluate({Outer: make});
      await updated();
      expect(root.innerHTML).toBe('<a class="active" data-mid="5">inner</a>');
    }
    middleware.destroy();
  });

  it('replaces the root of a tree that was moved out of where it was rendered', async() => {
    const module = createModule();
    const {Plate} = module.evaluate({Plate: () => <div>one</div>});
    const holder = document.createElement('div');
    dispose = render(() => <Plate />, holder);
    root.append(holder.firstElementChild!);
    module.evaluate({Plate: () => <div>two</div>});
    await updated();
    expect(root.innerHTML).toBe('<div>two</div>');
  });

  it('runs again the component that wired a ref of the changed one', async() => {
    const module = createModule();
    const {List} = module.evaluate({List: (props) => <ul ref={props.ref} />});
    const parent = createModule();
    const {Screen} = parent.evaluate({Screen: (_props, self) => {
      let list!: HTMLElement;
      onMount(() => list.append('filled by hand'));
      return <div>{$$create(self, List, {ref: (el: HTMLElement) => list = el})}</div>;
    }});
    dispose = render(() => <Screen />, root);
    expect(root.innerHTML).toBe('<div><ul>filled by hand</ul></div>');
    module.evaluate({List: (props) => <ul class="new" ref={props.ref} />});
    await updated();
    expect(root.innerHTML).toBe('<div><ul class="new">filled by hand</ul></div>');
  });

  it('gives a component run again the text it came with in a fragment', async() => {
    const module = createModule();
    const {Caption} = module.evaluate({Caption: (props) => <p>{props.text}</p>});
    const text = document.createDocumentFragment();
    text.append('Hello, ', document.createElement('br'), 'world');
    dispose = render(() => <Caption text={text} />, root);
    module.evaluate({Caption: (props) => <h1>{props.text}</h1>});
    await updated();
    expect(root.innerHTML).toBe('<h1>Hello, <br>world</h1>');
  });

  it('has the host build itself again when a component in it changes, once for all of them', async() => {
    const module = createModule();
    const {Text, Time} = module.evaluate({Text: () => <b>one</b>, Time: () => <i>1</i>});
    const rerender = vi.fn();
    const bubble = document.createElement('div');
    root.append(bubble);
    dispose = render(() => [<Text />, <Time />], bubble);
    hotHost({} as any, bubble, {rerender, whole: true});
    module.evaluate({Text: () => <b>two</b>, Time: () => <i>2</i>});
    await updated();
    expect(rerender).toHaveBeenCalledTimes(1);
    expect(bubble.innerHTML).toBe('<b>one</b><i>1</i>');
  });

  it('has a host that only its own component fills build itself for that one, not for those inside', async() => {
    const module = createModule();
    const {Button} = module.evaluate({Button: () => <button>one</button>});
    const screen = createModule();
    const makeScreen = () => ({Tab: (_props: any, self: any) => <main>{$$create(self, Button, {})}</main>});
    const {Tab} = screen.evaluate(makeScreen());
    const rerender = vi.fn();
    dispose = render(() => <Tab />, root);
    hotHost({} as any, root, {rerender, filled: true});
    module.evaluate({Button: () => <button>two</button>});
    await updated();
    expect(rerender).not.toHaveBeenCalled();
    expect(root.innerHTML).toBe('<main><button>two</button></main>');
    screen.evaluate(makeScreen());
    await updated();
    expect(rerender).toHaveBeenCalledTimes(1);
  });

  it('opens a popup again by the call that opened it when the function its content is written in changes, and only then', async() => {
    const module = createModule();
    const {Button} = module.evaluate({Button: () => <button>one</button>});
    const url = '/src/hot-opened.tsx', key = url + '#showPopup';
    const opened: string[] = [];
    let confirm!: (value: string) => void;
    let latest!: (name: string) => Promise<string>;
    const version = (mark: string) => (name: string): Promise<string> => {
      const opener = hotOpening(key, () => latest(name));
      if(opener.isCaller) return opener.result as Promise<string>;
      opened.push(mark + name);
      return new Promise((resolve) => {
        confirm = resolve;
        let close!: () => void;
        renderHotOpened(opener, () => close(), () => {
          close = render(() => <p>{mark + name}<Button /></p>, root);
        });
      });
    };
    latest = version('a');
    const register = (hash: string) => keepFunctions(url, () => ({showPopup: latest}), {showPopup: [hash, [], 2]}, undefined, () => {});
    register('1');
    const result = latest('X');
    module.evaluate({Button: () => <button>two</button>});
    await updated();
    expect(opened).toEqual(['aX']);
    expect(root.innerHTML).toBe('<p>aX<button>two</button></p>');
    latest = version('b');
    register('2');
    await updated();
    expect(opened).toEqual(['aX', 'bX']);
    expect(root.innerHTML).toBe('<p>bX<button>two</button></p>');
    confirm('chosen');
    expect(await result).toBe('chosen');
  });

  it('has what a popup returned to its caller go on for the popup opened again', async() => {
    const key = '/src/hot-returned.tsx#showPopup';
    const makes: (() => unknown)[] = [];
    const show = (make: () => unknown): any => {
      const opener = hotOpening(key, () => show(make));
      if(opener.isCaller) return opener.result;
      makes.push(() => renderHotOpened(opener, () => {}, () => {}));
      makes[makes.length - 1]();
      return make();
    };
    const reloaded: string[] = [];
    setReloadHandler((path, reason) => reloaded.push(reason));
    const again = () => reopen(key);

    const hidden: number[] = [];
    let shown = 0;
    const handle = show(() => {
      const id = ++shown;
      const emitter = new EventListenerBase<{finish: (id: number) => void}>();
      return Object.assign(emitter, {hide: () => hidden.push(id), finish: () => emitter.dispatchEvent('finish', id)});
    });
    const finished = vi.fn();
    handle.addEventListener('finish', finished);
    await again();
    handle.hide();
    handle.finish();
    expect(hidden).toEqual([2]);
    expect(finished).toHaveBeenCalledWith(2);
    expect(reloaded).toEqual([]);
  });

  it('settles the deferred promise a caller got with that of the popup opened again', async() => {
    const key = '/src/hot-deferred.tsx#showPasscode';
    const made: CancellablePromise<string>[] = [];
    const show = (): any => {
      const opener = hotOpening(key, () => show());
      if(opener.isCaller) return opener.result;
      renderHotOpened(opener, () => {}, () => {});
      const deferred = deferredPromise<string>();
      made.push(deferred);
      return deferred;
    };
    const [first, second] = [show(), show()] as Promise<string>[];
    await reopen(key);
    expect(made).toHaveLength(4);
    made[2].resolve('1234');
    made[3].reject('closed');
    await expect(first).resolves.toBe('1234');
    await expect(second).rejects.toBe('closed');
  });

  it('reloads for a popup whose opener holds more of it than functions', async() => {
    const key = '/src/hot-filled.tsx#showSlider';
    const show = (): any => {
      const opener = hotOpening(key, () => show());
      if(opener.isCaller) return opener.result;
      renderHotOpened(opener, () => {}, () => {});
      return {slider: {tabs: []}, close: () => {}};
    };
    const reloaded = catchReloads();
    show();
    await reopen(key);
    expect(reloaded).toEqual(['whoever opened it holds what that returned']);
  });

  it('hands a popup with getters on to a caller that has taken nothing out of it, and makes the call it was opened within instead when one has', async() => {
    const keys = {pick: '/src/hot-pick.tsx#showPick', country: '/src/hot-country.tsx#showCountry'};
    const calls: string[] = [], hidden: number[] = [];
    let shown = 0;
    const showPick = (name: string): any => {
      const opener = hotOpening(keys.pick, () => showPick(name));
      if(opener.isCaller) return opener.result;
      const id = ++shown;
      calls.push('pick ' + name);
      const forget = renderHotOpened(opener, () => {}, () => {});
      return {get selector() { return {id}; }, hide: () => {
        hidden.push(id);
        forget();
      }};
    };
    const showCountry = (): any => {
      const opener = hotOpening(keys.country, () => showCountry());
      if(opener.isCaller) return opener.result;
      calls.push('country');
      const popup = hotWithin(opener, showPick)('country');
      calls.push('set up ' + popup.selector.id);
      return popup;
    };
    const reloaded = catchReloads();
    const change = async(key: string) => {
      calls.length = 0;
      await reopen(key);
    };

    const plain = showPick('plain');
    await change(keys.pick);
    expect(calls).toEqual(['pick plain']);
    plain.hide();
    expect(hidden).toEqual([2]);

    const country = showCountry();
    await change(keys.pick);
    expect(calls).toEqual(['country', 'pick country', 'set up 4']);
    expect(reloaded).toEqual([]);
    expect(country.selector.id).toBe(4);
    await change(keys.country);
    expect(reloaded).toEqual(['whoever opened it holds what that returned']);
  });

  it('makes the outer call again for a popup its opener has shown by the handle', async() => {
    const keys = {peer: '/src/hot-peer.tsx#showPeer', mute: '/src/hot-mute.ts#showMute'};
    const shown: number[] = [];
    let made = 0;
    const showPeer = (): any => {
      const opener = hotOpening(keys.peer, () => showPeer());
      if(opener.isCaller) return opener.result;
      const id = ++made;
      renderHotOpened(opener, () => {}, () => {});
      return {show: () => shown.push(id)};
    };
    const showMute = (): any => {
      const opener = hotOpening(keys.mute, () => showMute());
      if(opener.isCaller) return opener.result;
      hotWithin(opener, showPeer)().show();
    };
    showMute();
    await reopen(keys.peer);
    expect(shown).toEqual([1, 2]);
  });

  it('follows what the class of a method calls to what the method made', async() => {
    const url = '/src/hot-made-by-method.tsx', itemsOf = () => [], other = () => {};
    const register = (hash: string) => keepFunctions(url, () => ({itemsOf, other}), {itemsOf: [hash, [], 1], other: ['same', [], 1]}, undefined, () => {});
    register('1');
    class Tab {}
    class Plain {}
    keepClasses(url, {Tab, Plain}, {}, undefined, undefined, undefined, () => ({itemsOf, other}), undefined, undefined, {Tab: ['1', ['itemsOf']], Plain: ['1', ['other']]});
    const rerender = vi.fn();
    for(const name of ['Tab', 'Plain']) {
      const element = document.createElement('div');
      root.append(element);
      hotHost(hot, element, {rerender: () => rerender(name)});
      element.append(keepMade(`class:${url}#${name}.fill`, document.createElement('p')));
    }
    register('2');
    await updated();
    expect(rerender.mock.calls).toEqual([['Tab']]);
  });

  it('builds again the host of what a function made when what it calls changes, but not a host of its own code alone', async() => {
    const url = '/src/hot-made-through.tsx';
    const format = () => {}, row = () => {};
    const register = (hash: string) => keepFunctions(url, () => ({format, row}), {format: [hash, [], 1], row: ['same', ['format'], 1]}, () => ({format}), () => {});
    register('1');
    const rerender = vi.fn();
    for(const own of [false, true]) {
      const element = document.createElement('div');
      root.append(element);
      hotHost(hot, element, {own, rerender: () => rerender(own)});
      element.append(keepMade(url + '#row', document.createElement('p')));
    }
    register('2');
    await updated();
    expect(rerender.mock.calls).toEqual([[false]]);
  });

  it('builds the host a component stands in when the one whose ref made it stands elsewhere, or is gone', async() => {
    const module = createModule();
    const {List, Tabs} = module.evaluate({List: () => <ul />, Tabs: (props: {onRef: () => void}) => <nav ref={() => props.onRef()} />}, {List: 'one', Tabs: 'same'});
    const [folder, bar] = [document.createElement('div'), document.createElement('div')];
    root.append(folder, bar);
    const rerender = vi.fn(), rerenderBar = vi.fn();
    hotHost(hot, folder, {rerender});
    hotHost(hot, bar, {whole: true, rerender: rerenderBar});
    // the list is taken out of the root that is made in the ref, by hand
    const fill = () => createRoot(() => folder.replaceChildren(unwrapSolidElement(<List />) as HTMLElement));
    const disposeBar = render(() => <Tabs onRef={fill} />, bar);
    const change = async(code: string) => {
      module.evaluate({List: () => <ul />, Tabs: () => <nav />}, {List: code, Tabs: 'same'});
      await updated();
    };
    await change('two');
    expect([rerender.mock.calls.length, rerenderBar.mock.calls.length]).toEqual([1, 0]);
    disposeBar();
    await change('three');
    expect([rerender.mock.calls.length, rerenderBar.mock.calls.length]).toEqual([2, 0]);
  });

  it('closes what is no popup and opens it by the same call', async() => {
    const key = '/src/hot-tooltip.tsx#showTip';
    const log: string[] = [];
    const showTip = (text: string): any => {
      const opener = hotOpening(key, () => showTip(text));
      if(opener.isCaller) return opener.result;
      log.push('open ' + text);
      const forget = hotReopen(hot, () => log.push('close ' + text), undefined, opener);
      return {close: () => forget()};
    };
    const tip = showTip('a');
    const change = () => reopen(key);
    await change();
    expect(log).toEqual(['open a', 'close a', 'open a']);
    tip.close();
    await change();
    expect(log).toHaveLength(3);
  });

  it('gives what is opened again the text it came with in a fragment', async() => {
    const key = '/src/hot-fragment.tsx#showTip';
    const showTip = (text: DocumentFragment): any => {
      const opener = hotOpening(key, () => showTip(text));
      if(opener.isCaller) return opener.result;
      const tip = document.createElement('div');
      tip.append(text);
      root.append(tip);
      hotReopen(hot, () => tip.remove(), tip, opener);
    };
    const text = document.createDocumentFragment();
    text.append('words of it');
    showTip(text);
    await reopen(key);
    expect(root.innerHTML).toBe('<div>words of it</div>');
  });

  it('opens again for a component whose element code of the popup itself has added to', async() => {
    const key = '/src/hot-picker.tsx#showPicker', module = createModule();
    const {Row} = module.evaluate({Row: () => <a>one</a>});
    let opened = 0;
    const showPicker = (): any => {
      const opener = hotOpening(key, () => showPicker());
      if(opener.isCaller) return opener.result;
      ++opened;
      const list = document.createElement('div');
      root.append(list);
      hotReopen(hot, () => list.remove(), list, opener);
      const row = unwrapSolidElement(<Row />) as HTMLElement;
      row.prepend('checkbox ');
      list.append(row);
    };
    showPicker();
    module.evaluate({Row: () => <a>two</a>});
    await updated();
    expect(opened).toBe(2);
    expect(root.innerHTML).toBe('<div><a>checkbox two</a></div>');
  });

  it('opens again only the popup a component of it changed in, not the one it was opened from by a press', async() => {
    const keys = {menu: '/src/hot-menu.tsx#showMenu', picker: '/src/hot-inner-picker.tsx#showPicker'};
    const opened: string[] = [], closed: string[] = [];
    let press: () => void;
    const show = (name: keyof typeof keys, opener: any, content: () => void) => {
      if(opener.isCaller) return opener.result;
      opened.push(name);
      renderHotOpened(opener, () => closed.push(name), content);
    };
    const showPicker = (): any => {
      const opener = hotOpening(keys.picker, () => showPicker());
      return show('picker', opener, () => pickerHost = getCurrentHotHost()!);
    };
    const showMenu = (): any => {
      const opener = hotOpening(keys.menu, () => showMenu());
      return show('menu', opener, () => press = () => hotWithin(opener, showPicker)());
    };
    let pickerHost: HotHost;
    showMenu();
    press!();
    rerenderHotHost(pickerHost!);
    await updated();
    expect(opened).toEqual(['menu', 'picker', 'picker']);
    expect(closed).toEqual(['picker']);
    await reopen(keys.menu);
    expect(opened).toEqual(['menu', 'picker', 'picker', 'menu']);
  });

  it('opens again only what a press opened from a function that opens by another one', async() => {
    const keys = {peer: '/src/hot-by-peer.tsx#showPeer', mute: '/src/hot-by-mute.tsx#showMute', date: '/src/hot-by-date.tsx#showDate'};
    const opened: string[] = [];
    let press: () => void, dateHost: HotHost;
    const make = (name: keyof typeof keys, run: (opener: any) => void) => {
      const open = (): any => {
        const opener = hotOpening(keys[name], () => open());
        if(opener.isCaller) return opener.result;
        opened.push(name);
        run(opener);
      };
      return open;
    };
    const showDate = make('date', (opener) => renderHotOpened(opener, () => {}, () => dateHost = getCurrentHotHost()!));
    const showPeer = make('peer', (opener) => renderHotOpened(opener, () => {}, () => {}));
    const showMute = make('mute', (opener) => {
      hotWithin(opener, showPeer)();
      press = () => hotWithin(opener, showDate)();
    });
    showMute();
    press!();
    for(let i = 0; i < 2; ++i) {
      rerenderHotHost(dateHost!);
      await updated();
    }
    expect(opened).toEqual(['mute', 'peer', 'date', 'date', 'date']);
  });

  it('reloads when a function whose popup is open is gone', async() => {
    const url = '/src/hot-gone.tsx', reasons: string[] = [];
    setReloadHandler((_path, reason) => reasons.push(reason));
    const showIt = (): any => {
      const opener = hotOpening(url + '#showIt', () => showIt());
      if(opener.isCaller) return opener.result;
      renderHotOpened(opener, () => {}, () => {});
    };
    keepFunctions(url, () => ({showIt}), {showIt: ['1', [], 2]}, undefined, () => {});
    showIt();
    keepFunctions(url, () => ({showOther: showIt}), {showOther: ['1', [], 2]}, undefined, () => {});
    await updated();
    expect(reasons).toEqual(['showIt is gone, and what it opened is still open']);
  });

  it('reloads when the content of a popup opened after a wait fails, the second time', async() => {
    const reasons = catchReloads(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fails = false;
    const key = '/src/hot-late.tsx#showLate';
    const showLate = (): any => {
      const opener = hotOpening(key, () => showLate());
      if(opener.isCaller) return opener.result;
      return Promise.resolve().then(() => {
        renderHotOpened(opener, () => {}, () => {
          if(fails) throw new Error('a typo');
        });
      });
    };
    await showLate();
    fails = true;
    await reopen(key);
    expect(reasons).toEqual(['what it opens could not be opened again']);
    expect(hotOpenedBy((code) => code === key)).toEqual([]);
    error.mockRestore();
  });

  it('renders again whoever called for the text of a function named as a component', async() => {
    const labels = createModule();
    const {Label} = labels.evaluate({Label: (props) => props ? 'props' : 'one'});
    const {Box} = createModule().evaluate({Box: () => <div>{Label()}</div>}, undefined, {Label});
    dispose = render(() => <Box />, root);
    // called with nothing, it is given nothing
    expect(root.textContent).toBe('one');
    labels.evaluate({Label: () => 'two'});
    await updated();
    expect(root.textContent).toBe('two');
  });

  it('reloads when what was closed cannot be opened again', async() => {
    const reasons = catchReloads(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fails = false;
    const make = (key: string, isAsync: boolean) => {
      const open = (): any => {
        const opener = hotOpening(key, () => open());
        if(opener.isCaller) return opener.result;
        const run = () => {
          if(fails) throw new Error('a typo');
          renderHotOpened(opener, () => {}, () => {});
        };
        return isAsync ? Promise.resolve().then(run) : run();
      };
      return open;
    };
    make('/src/hot-sync.tsx#showSync', false)();
    await make('/src/hot-async.tsx#showAsync', true)();
    fails = true;
    await reopen('/src/hot-sync.tsx#showSync');
    expect(reasons).toEqual(['what it opens could not be opened again']);
    await reopen('/src/hot-async.tsx#showAsync');
    expect(reasons).toHaveLength(2);
    error.mockRestore();
  });

  it('leaves a piece that cannot be made again for the next edit', async() => {
    let made = 0;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const piece = hotPiece(hot, () => {
      const id = ++made, container = document.createElement('div');
      if(id === 2) throw new Error('a typo');
      container.textContent = String(id);
      return {container, destroy: () => {}};
    });
    root.append(piece.container);
    rerenderHotHosts('div > div');
    await updated();
    expect(root.textContent).toBe('1');
    rerenderHotHosts('div > div');
    await updated();
    expect(root.textContent).toBe('3');
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('does not take what a function filled again for what its earlier code left', async() => {
    const url = '/src/hot-filled-again.tsx', element = document.createElement('div');
    const reloaded = catchReloads();
    const fill = () => keepMade(url + '#fill', element);
    const register = (hash: string) => keepFunctions(url, () => ({fill}), {fill: [hash, [], 1]}, undefined, () => {});
    register('1');
    root.append(element);
    fill();
    hotHost(hot, element, {rerender: fill});
    vi.useFakeTimers();
    register('2');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reloaded).toEqual([]);
    hotHost(hot, element, {rerender: () => {}});
    register('3');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reloaded).toEqual(['fill: what it made is still on the page, and nothing builds it again']);
  });

  it('makes a piece whose maker keeps it anew in its place', async() => {
    let made = 0;
    const destroyed: number[] = [];
    const piece = hotPiece(hot, () => {
      const id = ++made, container = document.createElement('div');
      container.textContent = String(id);
      return {container, destroy: () => {
        destroyed.push(id);
        container.remove();
      }};
    });
    root.append('before ', piece.container, ' after');
    rerenderHotHosts('div > div');
    await updated();
    expect(root.textContent).toBe('before 2 after');
    expect(destroyed).toEqual([1]);
    piece.destroy();
    expect(destroyed).toEqual([1, 2]);
  });

  it('leaves alone a component that only opens the popup that changed', async() => {
    const url = '/src/hot-opened-only.tsx';
    const showPopup = () => {};
    const register = (hash: string) => keepFunctions(url, () => ({showPopup}), {showPopup: [hash, [], 2]}, undefined, () => {});
    register('1');
    let runs = 0;
    const {Button} = createModule().evaluate({Button: () => (++runs, <button onClick={showPopup} />)}, undefined, {showPopup});
    dispose = render(() => <Button />, root);
    register('2');
    await updated();
    expect(runs).toBe(1);
  });

  it('reloads for what a function made that stays on the page after its code changed, a hidden one once it is shown', async() => {
    vi.useFakeTimers();
    let show!: (entries: {isIntersecting: boolean}[]) => void;
    const observed: Element[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof show) {
        show = callback;
      }
      observe(element: Element) {
        observed.push(element);
      }
      disconnect() {}
    });
    const reloaded: string[] = [];
    setReloadHandler((path, reason) => reloaded.push(path + ' ' + reason));
    const url = '/src/hot-made.tsx';
    const register = (hash: string) => keepFunctions(url, () => ({row: () => {}}), {row: [hash, [], 1]}, undefined, () => {});
    const make = (tag = 'div') => keepMade(url + '#row', document.createElement(tag));
    register('1');
    const kept = make();
    root.append(kept);
    const hidden = make('p');
    hidden.checkVisibility = () => false;
    root.append(hidden);
    register('2');
    await vi.advanceTimersByTimeAsync(100);
    kept.replaceWith(make());
    await vi.advanceTimersByTimeAsync(4000);
    show([{isIntersecting: false}]);
    expect(observed).toEqual([hidden]);
    expect(reloaded).toEqual([]);
    show([{isIntersecting: true}]);
    expect(reloaded).toEqual([url + ' row: what it made is still on the page, and nothing builds it again']);
  });

  it('has the host build itself again for what a function made in the ref of a component that stands elsewhere', async() => {
    const url = '/src/hot-made-in-ref.tsx', module = createModule();
    const place = document.createElement('div'), row = document.createElement('p');
    const register = (hash: string) => keepFunctions(url, () => ({makeRow}), {makeRow: [hash, [], 1]}, undefined, () => {});
    const makeRow = () => keepMade(url + '#makeRow', row);
    register('1');
    let runs = 0, built = 0;
    const {Tabs} = module.evaluate({Tabs: () => {
      ++runs;
      return <nav ref={() => place.append(makeRow())} />;
    }});
    root.append(place, wrapSolidComponent(() => <Tabs />, getMiddleware().get()));
    hotHost(hot, place, {rerender: () => ++built});
    register('2');
    await updated();
    expect([runs, built]).toEqual([1, 1]);
  });

  it('has the host build itself again when what a function made in it changed', async() => {
    const url = '/src/hot-made-in-host.tsx';
    const register = (hash: string) => keepFunctions(url, () => ({icon: () => {}}), {icon: [hash, [], 1]}, undefined, () => {});
    register('1');
    root.append(keepMade(url + '#icon', document.createElement('i')));
    const rerender = vi.fn(() => root.replaceChildren());
    hotHost({} as any, root, {rerender});
    register('2');
    await updated();
    expect(rerender).toHaveBeenCalledTimes(1);
  });

  it('keeps what was there when the new code throws, and recovers with the next edit', async() => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const module = createModule();
    const {Title} = module.evaluate({Title: () => <b>one</b>});
    dispose = render(() => <Title />, root);
    module.evaluate({Title: () => {
      throw new Error('a mistake');
    }});
    await updated();
    expect(root.innerHTML).toBe('<b>one</b>');
    expect(error).toHaveBeenCalled();
    module.evaluate({Title: () => <b>three</b>});
    await updated();
    expect(root.innerHTML).toBe('<b>three</b>');
    error.mockRestore();
  });

  it('cleans up after the previous run, and keeps signals of the parent', async() => {
    const module = createModule();
    const cleaned = vi.fn();
    const {Counter} = module.evaluate({Counter: (props) => {
      onCleanup(cleaned);
      return <b>{props.count}</b>;
    }});
    const [count, setCount] = createSignal(1);
    dispose = render(() => <Counter count={count()} />, root);
    setCount(2);
    module.evaluate({Counter: (props) => <i>{props.count}</i>});
    await updated();
    expect(cleaned).toHaveBeenCalledTimes(1);
    expect(root.innerHTML).toBe('<i>2</i>');
    setCount(3);
    expect(root.innerHTML).toBe('<i>3</i>');
  });

  it('leaves the signals a component called as a function reads to whoever called it', () => {
    const module = createModule();
    const [name, setName] = createSignal('a');
    const {Name} = module.evaluate({Name: () => <b>{name()}</b>, Label: () => name()});
    const {Label} = module.evaluate({Name: () => <b>{name()}</b>, Label: () => name()});
    const seen: unknown[] = [];
    dispose = render(() => {
      createEffect(() => seen.push(Label({})));
      return unwrapSolidElement(createComponent(Name, {}));
    }, root);
    setName('b');
    expect(seen).toEqual(['a', 'b']);
    expect(root.innerHTML).toBe('<b>b</b>');
  });

  it('runs a component called as a function by an effect once a signal, and has the effect run again', async() => {
    const module = createModule();
    const [name, setName] = createSignal('a');
    const same = document.createElement('i');
    let runs = 0, effects = 0;
    const make = (mark: string) => ({Icon: () => {
      ++runs;
      same.textContent = mark + name();
      return same;
    }});
    const {Icon} = module.evaluate(make('1'));
    dispose = render(() => {
      createEffect(() => {
        ++effects;
        root.append(Icon({}));
      });
      return null;
    }, root);
    setName('b');
    expect([runs, effects, root.textContent]).toEqual([2, 2, '1b']);
    module.evaluate(make('2'));
    await updated();
    expect([runs, effects, root.textContent]).toEqual([3, 3, '2b']);
  });

  it('takes away what an effect leaves of a component it calls, and reloads when that fails', async() => {
    const module = createModule(), reasons: string[] = [];
    setReloadHandler((_path, reason) => reasons.push(reason));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const {Icon} = module.evaluate({Icon: () => <i>one</i>});
    dispose = render(() => {
      createEffect(() => root.append(Icon({})));
      return null;
    }, root);
    module.evaluate({Icon: () => <i>two</i>});
    await updated();
    expect(root.innerHTML).toBe('<i>two</i>');
    module.evaluate({Icon: () => {
      throw new Error('a typo');
    }});
    await updated();
    expect(reasons).toEqual(['it failed when run again']);
    error.mockRestore();
  });

  it('reloads for the component around the content of popups open over one another', async() => {
    const module = createModule(), reasons: string[] = [];
    setReloadHandler((_path, reason) => reasons.push(reason));
    const {PopupElement} = module.evaluate({PopupElement: () => <section />});
    let opened = 0;
    const ends: (() => void)[] = [];
    const make = (key: string) => {
      const open = (): any => {
        const opener = hotOpening(key, () => open());
        if(opener.isCaller) return opener.result;
        ++opened;
        renderHotOpened(opener, () => {}, () => ends.push(render(() => <PopupElement />, root)));
      };
      return open;
    };
    make('/src/hot-stack-a.tsx#showA')();
    make('/src/hot-stack-b.tsx#showB')();
    module.evaluate({PopupElement: () => <section>new</section>});
    await updated();
    expect(opened).toBe(2);
    expect(reasons).toEqual(['the popups open over one another would not come back in their order']);
    ends.forEach((end) => end());
  });

  it('opens a popup again when the component around its content changes, and leaves it there for one inside', async() => {
    const key = '/src/hot-shell.tsx#showShell';
    const shells = createModule(), inners = createModule();
    const {PopupElement} = shells.evaluate({PopupElement: (props) => <section>{props.children}</section>});
    const {Inner} = inners.evaluate({Inner: () => <a>inner</a>});
    let opened = 0;
    const showShell = (): any => {
      const opener = hotOpening(key, () => showShell());
      if(opener.isCaller) return opener.result;
      ++opened;
      let end: () => void;
      renderHotOpened(opener, () => end(), () => end = render(() => <PopupElement><Inner /></PopupElement>, root));
    };
    showShell();
    inners.evaluate({Inner: () => <a>other</a>});
    await updated();
    expect([opened, root.textContent]).toEqual([1, 'other']);
    shells.evaluate({PopupElement: (props) => <section>popup {props.children}</section>});
    await updated();
    expect([opened, root.textContent]).toEqual([2, 'popup other']);
    root.replaceChildren();
  });

  it('renders again what a function that is no component made', async() => {
    const module = createModule();
    const {Options} = module.evaluate({Options: () => ({size: 1})});
    const {Label} = createModule().evaluate({Label: () => <b>{Options({}).size}</b>}, undefined, {Options});
    dispose = render(() => <Label />, root);
    expect(root.innerHTML).toBe('<b>1</b>');
    module.evaluate({Options: () => ({size: 2})});
    await updated();
    expect(root.innerHTML).toBe('<b>2</b>');
  });

  it('has the object a function made its elements in hold the new ones', async() => {
    const module = createModule();
    const make = (mark: string) => ({Avatar: ({name}: {name: string}) => {
      const node = <div class="avatar">{mark + name}</div> as HTMLElement;
      return {node, rename: (name: string) => node.textContent = mark + name};
    }});
    const {Avatar} = module.evaluate(make('a'));
    const avatar = Avatar({name: 'X'});
    const old = avatar.node;
    old.classList.add('dialog-avatar');
    root.append(old);
    module.evaluate(make('b'));
    await updated();
    expect(root.innerHTML).toBe('<div class="avatar dialog-avatar">bX</div>');
    expect(avatar.node).not.toBe(old);
    avatar.rename('Y');
    expect(root.textContent).toBe('bY');
  });

  it('builds the hosts a class makes again when code it uses changes', async() => {
    const helper = '/src/hot-builder-helper.ts';
    const text = () => 'one';
    keepFunctions(helper, () => ({text}), {text: ['1', [], 1]}, undefined, () => {});
    class Bubbles { render() { return text(); } }
    keepClasses('/src/hot-builder.ts', {Bubbles}, {}, undefined, undefined, undefined, () => ({text}), undefined, undefined, {Bubbles: ['1', ['text']]});
    const rerender = vi.fn();
    const bubble = document.createElement('div');
    bubble.className = 'built-bubble';
    root.append(bubble);
    hotHost({} as any, bubble, {rerender});
    hotHostsBy({} as any, '.built-bubble', Bubbles);
    await updated();
    expect(rerender).not.toHaveBeenCalled();
    keepFunctions(helper, () => ({text: () => 'two'}), {text: ['2', [], 1]}, undefined, () => {});
    await updated();
    expect(rerender).toHaveBeenCalledTimes(1);
  });
});
