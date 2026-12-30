// @vitest-environment ./src/tests/domEnv.ts
import {listenForAnchorAuxClicks} from '@helpers/addAnchorListener';
import withAppInFrame from '@/tests/helpers/appWindowFrame';

describe('masked anchor aux click', () => {
  let showMaskedAlert: ReturnType<typeof vi.fn>;

  const auxClick = (element: Element, button = 1) => {
    const event = new MouseEvent('auxclick', {bubbles: true, cancelable: true, button});
    element.dispatchEvent(event);
    return event;
  };

  const makeAnchor = (attributes: Record<string, string>) => {
    const anchor = document.createElement('a');
    anchor.href = 'https://evil.example/login';
    anchor.target = '_blank';
    anchor.textContent = 'https://telegram.org';
    for(const name in attributes) anchor.setAttribute(name, attributes[name]);
    document.body.append(anchor);
    return anchor;
  };

  beforeAll(() => {
    listenForAnchorAuxClicks();
  });

  beforeEach(() => {
    showMaskedAlert = vi.fn();
    (window as any).showMaskedAlert = showMaskedAlert;
  });

  afterEach(() => {
    delete (window as any).showMaskedAlert;
    document.body.replaceChildren();
  });

  test.each([
    ['', (callback: (win: Window) => void) => callback(window)],
    [' in the window the client moved into', withAppInFrame]
  ])('asks before a middle click opens a masked link%s', (_, inWindow) => inWindow((win) => {
    const anchor = makeAnchor({onclick: 'showMaskedAlert(this)'});
    win.document.body.append(anchor);

    const event = auxClick(anchor);

    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(anchor);
    expect(event.defaultPrevented).toBe(true);
  }));

  test('asks before a middle click opens a masked web-page box', () => {
    const box = makeAnchor({'data-callback': 'showMaskedAlert'});

    const event = auxClick(box);

    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('leaves a plain link to the browser', () => {
    const event = auxClick(makeAnchor({}));

    expect(showMaskedAlert).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('leaves a plain link nested in a masked box to the browser', () => {
    const box = makeAnchor({'data-callback': 'showMaskedAlert'});
    const nested = document.createElement('a');
    nested.href = 'https://telegram.org';
    box.append(nested);

    const event = auxClick(nested);

    expect(showMaskedAlert).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('does what a click does on a link only the app can open', () => {
    const search = vi.fn();
    const hashtag = makeAnchor({href: 'tg://search_hashtag?hashtag=news', onclick: 'searchByHashtag(this)', target: ''});
    hashtag.onclick = search;

    const event = auxClick(hashtag);

    expect(search).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('leaves a link that opens in a tab too to the browser', () => {
    const resolve = vi.fn();
    const link = makeAnchor({href: 'https://t.me/telegram', onclick: 'resolve(this)'});
    link.onclick = resolve;

    const event = auxClick(link);

    expect(resolve).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('ignores a right click, which opens no tab of its own', () => {
    auxClick(makeAnchor({onclick: 'showMaskedAlert(this)'}), 2);

    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test('keeps its hands off an already cancelled click', () => {
    const anchor = makeAnchor({onclick: 'showMaskedAlert(this)'});
    anchor.addEventListener('auxclick', (e) => e.preventDefault());

    auxClick(anchor);

    expect(showMaskedAlert).not.toHaveBeenCalled();
  });
});
