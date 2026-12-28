// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  disposes: [] as VoidFunction[],
  selectorOptions: undefined as any,
  setInnerPeer: vi.fn(),
  sidebarLeft: {},
  sidebarRight: {sharedMediaTab: undefined as any, getHistory: vi.fn(), closeTabsUntilTab: vi.fn(), closeAllTabsNaturally: vi.fn()},
  tab: undefined as any,
  rights: [] as string[],
  toastError: vi.fn(),
  toggleParticipantsHidden: vi.fn()
}));

vi.mock('@components/toastError', () => ({default: mocks.toastError}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({
    collect: (promise: Promise<void>) => {
      mocks.collected = promise;
    }
  })
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));

vi.mock('@components/solidJsTabs/tabs', () => ({
  AppChatMembersTab: class AppChatMembersTab {}
}));

vi.mock('@components/rowTsx', async() => {
  const {createEffect} = await import('solid-js');
  const {insert} = await import('solid-js/web');
  const part = (props: any, className: string) => {
    const element = document.createElement('div');
    element.classList.add(className);
    insert(element, () => props.children);
    return element;
  };
  const Row = Object.assign((props: any) => {
    const element = document.createElement('div');
    element.classList.add('row');
    createEffect(() => element.classList.toggle('is-disabled', !!props.disabled));
    insert(element, () => props.children);
    return element;
  }, {
    CheckboxFieldToggle: (props: any) => part(props, 'row-checkbox-field-toggle'),
    Icon: (props: any) => part(props, `row-icon-${props.icon}`),
    Title: (props: any) => part(props, 'row-title')
  });

  return {default: Row};
});

vi.mock('@components/checkboxFieldTsx', async() => {
  const {createEffect, untrack} = await import('solid-js');

  return {
    default: (props: any) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      label.append(input);
      createEffect(() => {
        input.checked = props.signal?.[0]() ?? !!props.checked;
        input.disabled = !!props.disabled;
      });
      input.addEventListener('change', () => {
        props.signal?.[1](input.checked);
        untrack(() => props.onChange?.(input.checked));
      });
      return label;
    }
  };
});

vi.mock('@components/sidebarRight/tabs/participantsSelector', () => ({
  createSelectorForParticipants: (options: any) => {
    mocks.selectorOptions = options;
    const container = document.createElement('div');
    container.append(document.createElement('div'));
    const selector = {
      participants: new Map(),
      scrollable: {
        append: (...elements: Node[]) => container.append(...elements),
        container
      }
    };
    mocks.tab.content.append(container);
    return {selector, loadPromise: Promise.resolve()};
  }
}));

vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appImManager: {setInnerPeer: mocks.setInnerPeer}, appSidebarLeft: mocks.sidebarLeft, appSidebarRight: mocks.sidebarRight}
}));

vi.mock('@components/popups/channelsTooMuch', () => ({
  handleChannelsTooMuch: (callback: () => Promise<any>) => callback()
}));

vi.mock('@components/appSelectPeers', () => ({
  default: class AppSelectPeers {}
}));

vi.mock('@components/addChatUsers', () => ({
  default: vi.fn()
}));

vi.mock('@helpers/dom/clickEvent', async() => ({
  attachClickEvent: (await import('@/tests/helpers/domMocks')).attachPlainClickEvent
}));

vi.mock('@components/buttonCorner', () => ({
  default: () => document.createElement('button')
}));

vi.mock('@helpers/dom/createParticipantContextMenu', () => ({
  default: vi.fn()
}));

vi.mock('@appManagers/utils/chats/hasRights', () => ({
  default: (_chat: unknown, action: string) => mocks.rights.includes(action)
}));

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => document.createTextNode(key)
}));

import ChatMembers from '@components/sidebarRight/tabs/chatMembers';

describe('ChatMembers Hide Members', () => {
  let container: HTMLDivElement;
  let dispose: VoidFunction;
  let participantsHidden: boolean;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.disposes = [];
    mocks.collected = undefined;
    mocks.rights = ['just_admin', 'ban_users'];
    participantsHidden = false;
    container = document.createElement('div');
    const content = document.createElement('div');
    document.body.append(container, content);
    mocks.toggleParticipantsHidden.mockResolvedValue(undefined);
    mocks.tab = {
      container: document.createElement('div'),
      content,
      title: document.createElement('div'),
      listenerSetter: {},
      managers: {
        apiManager: {
          getAppConfig: vi.fn().mockResolvedValue({hidden_members_group_size_min: 100})
        },
        appChatsManager: {
          getChat: vi.fn().mockResolvedValue({
            _: 'channel',
            id: 42 as ChatId,
            participants_count: 500,
            pFlags: {}
          }),
          isBroadcast: vi.fn().mockResolvedValue(false),
          toggleParticipantsHidden: mocks.toggleParticipantsHidden
        },
        appProfileManager: {
          getChannelFull: vi.fn(() => Promise.resolve({
            _: 'channelFull',
            pFlags: {participants_hidden: participantsHidden || undefined}
          }))
        }
      },
      middlewareHelper: {
        // the section is mounted through wrapSolidComponent, which parks its dispose on onClean
        get: () => Object.assign(() => true, {
          onDestroy: vi.fn(),
          onClean: (callback: VoidFunction) => mocks.disposes.push(callback)
        })
      },
      payload: 42 as ChatId,
      slider: mocks.sidebarLeft
    };
  });

  afterEach(() => {
    dispose?.();
    mocks.disposes.forEach((dispose) => dispose());
    document.body.replaceChildren();
  });

  const renderTab = async() => {
    dispose = render(() => <ChatMembers />, container);
    await mocks.collected;
    return (mocks.tab.content as HTMLElement).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  };

  it('sends both directions after each value is confirmed', async() => {
    const input = await renderTab();

    input.checked = true;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    await vi.waitFor(() => expect(input.disabled).toBe(false));

    input.checked = false;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    await vi.waitFor(() => expect(mocks.toggleParticipantsHidden).toHaveBeenCalledTimes(2));

    expect(mocks.toggleParticipantsHidden.mock.calls).toEqual([
      [42, true],
      [42, false]
    ]);
  });

  it('is not offered to an admin who may not ban', async() => {
    mocks.rights = ['just_admin'];
    expect(await renderTab()).toBeNull();
  });

  it('can be taken back in a group that has become too small for it, and not turned on', async() => {
    mocks.tab.managers.apiManager.getAppConfig.mockResolvedValue({hidden_members_group_size_min: 1000});
    expect(await renderTab()).toBeNull();
    dispose!();

    participantsHidden = true;
    expect((await renderTab())?.checked).toBe(true);
  });

  it('is offered by the size of the full info when the chat comes without one', async() => {
    mocks.tab.managers.appChatsManager.getChat.mockResolvedValue({_: 'channel', id: 42 as ChatId, pFlags: {}});
    mocks.tab.managers.appProfileManager.getChannelFull.mockResolvedValue({_: 'channelFull', pFlags: {}, participants_count: 500});
    expect(await renderTab()).not.toBeNull();
  });

  it('rolls back to the last confirmed value when saving fails', async() => {
    participantsHidden = true;
    const error = new Error('failed');
    mocks.toggleParticipantsHidden.mockRejectedValueOnce(error);
    const input = await renderTab();

    input.checked = false;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    await vi.waitFor(() => expect(input.checked).toBe(true));

    expect(mocks.toggleParticipantsHidden).toHaveBeenCalledWith(42, false);
    expect(mocks.toastError.mock.calls.map(([err]) => err)).toEqual([error]);
  });

  it('opens the chat with a member whose row is clicked', async() => {
    await renderTab();
    mocks.selectorOptions.onSelect(7 as PeerId, true);
    expect(mocks.setInnerPeer).toHaveBeenCalledExactlyOnceWith({peerId: 7});
  });

  it('leaves the profile on top of the right column for the chat opened from there', async() => {
    const profile = {};
    mocks.sidebarRight.sharedMediaTab = profile;
    mocks.sidebarRight.getHistory.mockReturnValue([profile, {}]);
    mocks.sidebarRight.closeTabsUntilTab.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mocks.tab.slider = mocks.sidebarRight;
    await renderTab();

    await mocks.selectorOptions.onSelect(7 as PeerId, true);
    expect(mocks.sidebarRight.closeTabsUntilTab).toHaveBeenCalledWith(profile);
    expect(mocks.setInnerPeer).toHaveBeenCalledTimes(1);

    // * a screen under the list keeps its unsaved changes
    await mocks.selectorOptions.onSelect(8 as PeerId, true);
    expect(mocks.setInnerPeer).toHaveBeenCalledTimes(1);
  });

  it('closes the profile opened in a popup, unless something there is not saved', async() => {
    mocks.sidebarRight.sharedMediaTab = {};
    const closeAllTabsNaturally = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mocks.tab.slider = {getHistory: () => [{}, {}], closeAllTabsNaturally};
    await renderTab();

    await mocks.selectorOptions.onSelect(7 as PeerId, true);
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
    await mocks.selectorOptions.onSelect(7 as PeerId, true);
    expect(mocks.setInnerPeer).toHaveBeenCalledExactlyOnceWith({peerId: 7});
  });
});
