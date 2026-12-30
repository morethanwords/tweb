// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {ChatType} from '@components/chat/chatType';
import deferredPromise from '@helpers/cancellablePromise';
import contextMenuController from '@helpers/contextMenuController';
import mediaSizes from '@helpers/mediaSizes';
import I18n from '@lib/langPack';

vi.doMock('@environment/touchSupport', () => ({default: true}));

let ChatContextMenu: typeof import('@components/chat/contextMenu').default;
beforeAll(async() => {
  ({default: ChatContextMenu} = await import('@components/chat/contextMenu'));
}, 120e3);

const wasMobile = mediaSizes.isMobile;
afterEach(() => {
  contextMenuController.close();
  mediaSizes.isMobile = wasMobile;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test.each([
  {rtl: false, width: 274, viewport: 360, delayed: false},
  {rtl: true, width: 162, viewport: 360, delayed: true},
  {rtl: false, width: 274, viewport: 320, delayed: false},
  {rtl: false, width: 274, viewport: 320, delayed: true},
  {rtl: true, width: 274, viewport: 320, delayed: false},
  {rtl: true, width: 162, viewport: 360, delayed: false, stripWidth: 110, expectedLeft: 150},
  {rtl: true, width: 162, viewport: 360, delayed: false, stripWidth: 0, expectedLeft: 180}
])('the message menu and its reactions fit on a $viewport px phone (menu $width px, RTL $rtl, delayed $delayed, strip $stripWidth)', async({
  rtl, width, viewport, delayed, stripWidth = 290, expectedLeft
}) => {
  mediaSizes.isMobile = true;
  vi.spyOn(I18n, 'getIsRTL').mockReturnValue(rtl);
  vi.stubGlobal('innerWidth', viewport);
  vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, viewport, 720));

  // JSDOM has no layout. Seven reactions and More take 290 px, anchored 40 px past the menu's inline end.
  const strip = document.createElement('div');
  const container = strip.appendChild(document.createElement('div'));
  const rendered = deferredPromise<void>();
  const show = () => {
    container.append(document.createElement('button'));
    strip.classList.add('is-visible');
    rendered.resolve();
  };
  if(!delayed && stripWidth) show();
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function(this: HTMLElement) {
    if(this === strip) return container.childElementCount ? stripWidth : 56;
    return this.classList.contains('btn-menu') ? width : 0;
  });
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(width);

  const peerId = (1).toPeerId();
  const bubble = makeMessageBubble(peerId, 10);
  const message = {_: 'message', peerId, mid: 10, pFlags: {}};
  const menu = new ChatContextMenu({
    type: ChatType.Chat, peerId, appConfig: {}, getScreenMiddleware: () => () => true,
    selection: {canSelectBubble: () => true, isMidSelected: () => false},
    bubbles: {toggleActiveBubble: vi.fn()},
    getMessageByPeer: () => message, getMidsByMid: () => [10]
  } as any, {
    appMessagesManager: {canForward: () => true, getGroupsFirstMessage: () => message}
  } as any);
  Object.assign(menu, {
    setButtons: () => {},
    buttons: [{text: 'Reply', verify: () => true}],
    createReactionsMenu: () => ({widthContainer: strip, container, rendered, init: async() => !!stripWidth, cleanup: vi.fn()})
  });

  menu.onContextMenu({target: bubble, pageX: 180, pageY: 260} as unknown as Touch);
  await vi.waitFor(() => expect(strip.parentElement?.classList.contains('active')).toBe(true));
  if(delayed) {
    const initialLeft = strip.parentElement!.style.left;
    show();
    await rendered;
    expect(strip.parentElement!.style.left).toBe(initialLeft);
  }
  const left = parseFloat(strip.parentElement!.style.left);
  if(expectedLeft !== undefined) expect(left).toBe(expectedLeft);
  if(!stripWidth) return;
  const overhang = -parseFloat(strip.style.getPropertyValue('--bubble-side-offset') || '-40');
  const stripLeft = rtl ? left - overhang : left + width + overhang - strip.offsetWidth;
  expect(Math.min(left, stripLeft)).toBeGreaterThanOrEqual(6);
  expect(Math.max(left + width, stripLeft + strip.offsetWidth)).toBeLessThanOrEqual(viewport - 6);
});
