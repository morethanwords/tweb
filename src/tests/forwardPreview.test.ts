// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import wrapReply, {type WrapReplyOptions} from '@components/wrappers/reply';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/peerTitle', () => ({default: class {
  public element = document.createTextNode('Alice');
}}));

let ChatInput: typeof import('@components/chat/input').default;
beforeAll(async() => {
  vi.doUnmock('@components/buttonMenu');
  ChatInput = (await import('@components/chat/input')).default;
  applyLocalLangPack();
}, 120_000);

test.each([
  {album: false, hidden: 'Photo'},
  {album: true, hidden: '2 forwarded messages'}
])('the forward preview follows Hide Caption and Show Caption (album=$album)', async({album, hidden}) => {
  const mids = album ? [7, 8] : [7];
  const photo = {
    _: 'message', mid: 7, peerId: 42, fromId: 42, pFlags: {}, grouped_id: album ? '1' : undefined,
    message: 'Saturday at 3',
    media: {_: 'messageMediaPhoto', pFlags: {}}
  };
  rootScope.managers = {appMessagesManager: {
    getMessageByPeer: async(_peer: PeerId, mid: number) => mid === photo.mid ? photo : {...photo, mid, message: ''},
    getMidsByMessage: async() => mids,
    getGroupedText: async() => photo
  }} as any;
  const content = document.createElement('div');
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {}, managers: rootScope.managers, listenerSetter: new ListenerSetter(),
    replyElements: {content}, setCurrentHover() {}, createReplyLineHover() {},
    setTopInfo(options: WrapReplyOptions) {
      content.replaceChildren(wrapReply(options).container);
    }
  });
  host.constructForwardElements();
  const {container, hideCaption, showCaption, hideSender, showSender} = host.forwardElements;
  container.classList.add('active');
  document.body.append(container, content);
  const subtitle = () => content.querySelector('.reply-subtitle')?.textContent;
  try {
    host.initMessagesForward({42: mids});
    await vi.waitFor(() => expect(subtitle()).toContain(photo.message));
    const original = subtitle();
    expect(original).toContain('Alice');
    hideCaption.element.click();
    expect(host.getForwardDrops()).toEqual({dropAuthor: true, dropCaptions: true});
    expect(subtitle()).toBe(hidden);
    showCaption.element.click();
    expect(subtitle()).toBe(original);
    hideSender.element.click();
    expect(subtitle()).not.toContain('Alice');
    if(!album) expect(subtitle()).toContain(photo.message);
    showSender.element.click();
    expect(subtitle()).toBe(original);

    host.initMessagesForward({42: mids}, undefined, undefined, {dropAuthor: true, dropCaptions: true});
    await vi.waitFor(() => expect(subtitle()).toBe(hidden));
    showCaption.element.click();
    expect(subtitle()).not.toContain('Alice');
    if(!album) expect(subtitle()).toContain(photo.message);
  } finally {
    host.listenerSetter.removeAll();
    container.remove();
    content.remove();
  }
});
