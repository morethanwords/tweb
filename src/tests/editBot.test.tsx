// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  setBotInfo: vi.fn(),
  tab: undefined as any
}));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    public clear = vi.fn();
  }
}));

vi.mock('@components/avatarNew', () => ({
  AvatarNewTsx: (): null => null
}));

vi.mock('@components/buttonTsx', () => {
  const makeButton = (props: any) => {
    const button = document.createElement(
      props.as === 'a' ? 'a' : 'button'
    );
    if(props.icon) {
      button.dataset.icon = props.icon;
    }
    if(props.disabled) {
      button.setAttribute('disabled', '');
    }
    props.ref?.(button);
    props.onClick && button.addEventListener('click', props.onClick);
    return button;
  };
  return {
    default: Object.assign(makeButton, {Corner: makeButton})
  };
});

vi.mock('@components/stars/transactionHistory', () => ({
  default: (): null => null
}));

vi.mock('@components/communities/editBotCommunitySection', () => ({
  default: (): null => null
}));

vi.mock('@components/inputFieldTsx', () => ({
  InputFieldTsx: (props: any) => {
    const input = document.createElement('input');
    input.dataset.name = props.name;
    input.dataset.maxLength = props.maxLength;
    input.readOnly = props.canBeEdited === false;
    input.value = props.value || '';
    // A real field reports the text it is filled with, its nonbreaking spaces made ordinary
    queueMicrotask(() => props.value && props.onRawInput?.(props.value.replace(/\u00A0/g, ' ')));
    // As a real field with a value and no original value would answer
    props.instanceRef?.({input, value: input.value, isValidToChange: () => true});
    input.addEventListener('input', () => props.onRawInput?.(input.value));
    return input;
  }
}));

vi.mock('@components/sidebarLeft/tabs/purchaseUsernameCaption', () => ({
  purchaseUsernameCaption: () => ({
    element: document.createElement('span'),
    setUsername: vi.fn()
  })
}));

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

vi.mock('@components/toast', () => ({
  toastNew: vi.fn()
}));

vi.mock('@components/usernameInputFieldTsx', () => ({
  default: (props: any) => {
    const field = {
      error: undefined as ApiError | undefined,
      value: props.originalValue,
      isValidToChange: () => false
    };
    props.instanceRef?.(field);
    return document.createElement('input');
  }
}));

vi.mock('@components/usernamesSection', () => ({
  default: (): null => null
}));

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => document.createTextNode(key)
}));

vi.mock('@lib/richTextProcessor/wrapUrl', () => ({
  default: (url: string) => ({url, onclick: 'openUrl'})
}));

import EditBot from '@components/sidebarRight/tabs/editBot';

describe('EditBot', () => {
  let container: HTMLDivElement;
  let dispose: VoidFunction | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.append(container);
    const content = document.createElement('div');
    document.body.append(content);
    mocks.setBotInfo.mockResolvedValue(undefined);
    mocks.tab = {
      close: vi.fn(),
      container: document.createElement('div'),
      content,
      listenerSetter: new ListenerSetter(),
      managers: {
        apiManager: {
          getLimit: vi.fn().mockResolvedValue(70)
        },
        appCommunitiesManager: {
          getJoinedCommunities: vi.fn().mockResolvedValue([])
        },
        appProfileManager: {
          getBotInfo: vi.fn().mockResolvedValue({about: 'About'}),
          getProfile: vi.fn().mockResolvedValue({_: 'userFull', pFlags: {}}),
          setBotInfo: mocks.setBotInfo,
          uploadProfilePhoto: vi.fn()
        },
        appUsersManager: {
          getUser: vi.fn().mockResolvedValue({
            _: 'user',
            id: 10 as UserId,
            pFlags: {bot: true},
            first_name: 'Bot',
            username: 'testbot'
          }),
          updateUsername: vi.fn()
        }
      },
      middlewareHelper: {
        get: () => (() => true)
      },
      payload: (10 as UserId).toPeerId(false),
      slider: {}
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
  });

  it('limits the bot\'s description by its own limit, not by the owner\'s bio', async() => {
    dispose = render(() => <EditBot />, container);
    await mocks.collected;

    expect(container.querySelector<HTMLInputElement>('[data-name="bio"]')!.dataset.maxLength).toBe('120');
  });

  it.each([
    ['first-name', 64, (value: string) => [10, value, undefined]],
    ['bio', 120, (value: string) => [10, undefined, value]]
  ])('does not save the field %s over its limit of %d', async(name, limit, saved) => {
    dispose = render(() => <EditBot />, container);
    await mocks.collected;

    const field = container.querySelector<HTMLInputElement>(`[data-name="${name}"]`)!;
    const initial = field.value;
    const type = (value: string) => {
      field.value = value;
      field.dispatchEvent(new InputEvent('input', {bubbles: true}));
    };
    const save = () => (mocks.tab.content as HTMLElement).querySelector<HTMLButtonElement>('[data-icon="check"]')!.click();

    type('a'.repeat(limit + 1));
    save();
    expect(mocks.setBotInfo).not.toHaveBeenCalled();

    // the mocked button reads `disabled` once: with nothing changed it goes, and a new one comes with the next change
    type(initial);
    type('😀'.repeat(limit));
    save();
    expect(mocks.setBotInfo).toHaveBeenCalledExactlyOnceWith(...saved('😀'.repeat(limit)));
  });

  it('renders reactively and saves changed bot info', async() => {
    dispose = render(() => <EditBot />, container);
    await mocks.collected;

    // The bot's username is changed in @BotFather ("This username cannot be
    // edited."); account.updateUsername would rename the user, not the bot.
    const username = container.querySelector<HTMLInputElement>('input[data-name="username"], input[name="username"]');
    expect(username?.readOnly).toBe(true);

    const firstName = container.querySelector<HTMLInputElement>(
      '[data-name="first-name"]'
    )!;
    firstName.value = 'Renamed Bot';
    firstName.dispatchEvent(new InputEvent('input', {bubbles: true}));

    await vi.waitFor(() => {
      expect(mocks.tab.content.querySelector('[data-icon="check"]'))
      .not.toBeNull();
    });
    (mocks.tab.content as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-icon="check"]'
    )!.click();

    await vi.waitFor(() => {
      expect(mocks.setBotInfo).toHaveBeenCalledWith(
        10,
        'Renamed Bot',
        undefined
      );
      expect(mocks.tab.close).toHaveBeenCalledOnce();
    });
    expect(mocks.tab.managers.appUsersManager.updateUsername).not.toHaveBeenCalled();
  });

  it('leaves the name for all languages alone when only the description changes', async() => {
    const {appProfileManager, appUsersManager} = mocks.tab.managers;
    appProfileManager.getBotInfo.mockResolvedValue({name: 'Default\u00A0name', about: 'About'});
    appUsersManager.getUser.mockResolvedValue({_: 'user', id: 10, pFlags: {bot: true}, first_name: 'Localized name', username: 'testbot'});
    dispose = render(() => <EditBot />, container);
    await mocks.collected;

    const about = container.querySelector<HTMLInputElement>('[data-name="bio"]')!;
    about.value = 'New about';
    about.dispatchEvent(new InputEvent('input', {bubbles: true}));
    await vi.waitFor(() => expect(mocks.tab.content.querySelector('[data-icon="check"]')).not.toBeNull());
    (mocks.tab.content as HTMLElement).querySelector<HTMLButtonElement>('[data-icon="check"]')!.click();

    await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalledOnce());
    expect(mocks.setBotInfo).toHaveBeenCalledWith(10, undefined, 'New about');
  });
});
