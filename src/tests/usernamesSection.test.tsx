// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

const sortableMock = vi.hoisted(() => ({args: undefined as any}));
const getPeer = vi.hoisted(() => vi.fn());
const reorderUsernames = vi.hoisted(() => vi.fn((): Promise<void> => Promise.resolve()));
const toastError = vi.hoisted(() => vi.fn());

vi.mock('@helpers/solid/createSortableList', () => ({
  createSortableList: (args: any) => {
    sortableMock.args = args;
    return {
      draggingId: (): string | null => null,
      dragHandleProps: () => ({onPointerDown: vi.fn()}),
      itemRef: () => () => {},
      itemStyle: () => ({})
    };
  }
}));

vi.mock('@helpers/listenerSetter', () => ({
  default: class ListenerSetter {
    public add() {
      return () => {};
    }

    public removeAll() {}
  }
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      appPeersManager: {getPeer},
      appUsernamesManager: {reorderUsernames}
    }
  }
}));

vi.mock('@components/section', () => ({
  default: (props: any) => <section>{props.children}</section>
}));

vi.mock('@components/usernameRow', () => ({
  default: (props: any) => (
    <div
      ref={(element) => props.ref?.(element)}
      data-sortable={!!props.sortHandlePointerDown}
      data-username={props.title.slice(1)}
      data-subtitle={props.subtitle}
      style={props.style}
    />
  )
}));

vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <div class="add-row">{props.children}</div>;
  Row.Icon = () => null as any;
  Row.Title = (props: any) => <span>{props.children}</span>;
  return {default: Row};
});

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/toastError', () => ({default: toastError}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({default: () => null as any, hotReloadGuard: {}}));

vi.mock('@helpers/dom/placeCaretAtEnd', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => key}));

import UsernamesSection from '@components/usernamesSection';

const username = (value: string, active: boolean) => ({
  _: 'username',
  pFlags: {active},
  username: value
} as any);

const mount = (peerId: PeerId, peer: object) => {
  const container = document.createElement('div');
  const dispose = render(() => (
    <UsernamesSection
      peerId={peerId}
      peer={peer as any}
      usernameInputField={{input: document.createElement('div')} as any}
    />
  ), container);
  return {container, dispose};
};

describe('UsernamesSection', () => {
  beforeEach(() => {
    sortableMock.args = undefined;
    reorderUsernames.mockReset().mockResolvedValue(undefined);
  });

  it('reorders Solid-owned rows without moving inactive usernames', () => {
    const peerId = {
      isUser: () => true,
      toUserId: () => 1
    } as PeerId;
    const usernames = [
      username('alpha', true),
      username('beta', true),
      username('gamma', true),
      username('inactive', false)
    ];
    const {container, dispose} = mount(peerId, {pFlags: {}, usernames});
    const renderedUsernames = () => Array.from(
      container.querySelectorAll<HTMLElement>('[data-username]'),
      (element) => element.dataset.username
    );

    expect(sortableMock.args.items().map((item: any) => item.username)).toEqual([
      'alpha',
      'beta',
      'gamma'
    ]);
    expect(container.querySelector('[data-username="inactive"]')?.getAttribute('data-sortable')).toBe('false');

    const active = sortableMock.args.items();
    sortableMock.args.onReorder([active[2], active[0], active[1]]);

    expect(renderedUsernames()).toEqual(['gamma', 'alpha', 'beta', 'inactive']);
    expect(reorderUsernames).toHaveBeenLastCalledWith({
      peerId,
      order: ['gamma', 'alpha', 'beta']
    });

    const reordered = sortableMock.args.items();
    sortableMock.args.onReorder([reordered[1], reordered[2], reordered[0]]);

    expect(renderedUsernames()).toEqual(['alpha', 'beta', 'gamma', 'inactive']);
    expect(reorderUsernames).toHaveBeenLastCalledWith({
      peerId,
      order: ['alpha', 'beta', 'gamma']
    });

    dispose();
  });

  it('puts the order back and says so when the server refuses the new one', async() => {
    const peerId = {isUser: () => true, toUserId: () => 3} as PeerId;
    const peer = {pFlags: {}, usernames: [username('alpha', true), username('beta', true)]};
    getPeer.mockResolvedValue(peer);
    const {container, dispose} = mount(peerId, peer);
    const renderedUsernames = () => Array.from(
      container.querySelectorAll<HTMLElement>('[data-username]'),
      (element) => element.dataset.username
    );

    const refusal = {type: 'USERNAME_INVALID'};
    let refuse!: VoidFunction;
    const answer = new Promise<void>((_, reject) => refuse = () => reject(refusal));
    answer.catch(() => {});
    reorderUsernames.mockReturnValueOnce(answer);
    const [alpha, beta] = sortableMock.args.items();
    sortableMock.args.onReorder([beta, alpha]);
    expect(renderedUsernames()).toEqual(['beta', 'alpha']);

    refuse();
    await new Promise((resolve) => setTimeout(resolve));
    expect(renderedUsernames()).toEqual(['alpha', 'beta']);
    expect(toastError.mock.calls.map(([err]) => err)).toEqual([refusal]);
    dispose();
  });

  it.each(['USERNAME_NOT_MODIFIED', 'CHAT_NOT_MODIFIED'])('says nothing when the order is so already: %s', async(type) => {
    toastError.mockClear();
    reorderUsernames.mockClear();
    const peerId = {isUser: () => true, toUserId: () => 4} as PeerId;
    const peer = {pFlags: {}, usernames: [username('alpha', true), username('beta', true)]};
    getPeer.mockResolvedValue(peer);
    const {dispose} = mount(peerId, peer);
    const [alpha, beta] = sortableMock.args.items();
    reorderUsernames.mockRejectedValueOnce({type});
    sortableMock.args.onReorder([beta, alpha]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(reorderUsernames).toHaveBeenCalledOnce();
    expect(toastError).not.toHaveBeenCalled();
    expect(sortableMock.args.items().map((item: any) => item.username)).toEqual(['beta', 'alpha']);
    dispose();
  });

  it('tells a bot\'s own, Premium and Fragment usernames apart and offers to add a Premium one', () => {
    const peerId = {
      isUser: () => true,
      toUserId: () => 2
    } as PeerId;
    const withFlags = (value: string, pFlags: Record<string, boolean>) => ({_: 'username', pFlags, username: value} as any);
    const render_ = (usernames: any[]) => {
      const {container, dispose} = mount(peerId, {pFlags: {bot: true}, usernames});
      const subtitles = Object.fromEntries(Array.from(
        container.querySelectorAll<HTMLElement>('[data-username]'),
        (element) => [element.dataset.username, element.dataset.subtitle]
      ));
      const canAdd = !!container.querySelector('.add-row');
      dispose();
      return {subtitles, canAdd};
    };

    expect(render_([
      withFlags('mainbot', {editable: true, active: true}),
      withFlags('hiddenbot', {editable: true}),
      withFlags('fragment', {active: true}),
      withFlags('sold', {})
    ])).toEqual({
      subtitles: {
        mainbot: 'UsernameLinkBotUsername',
        hiddenbot: 'BotUsername.HiddenStatus',
        fragment: 'UsernameLinkActive',
        sold: 'UsernameLinkInactive'
      },
      canAdd: true
    });

    expect(render_([
      withFlags('mainbot', {editable: true, active: true}),
      withFlags('mainai', {editable: true, deletable: true, active: true}),
      withFlags('oldapp', {editable: true, deletable: true, expired: true})
    ])).toEqual({
      subtitles: {
        mainbot: 'UsernameLinkBotUsername',
        mainai: 'UsernameLinkActive',
        oldapp: 'BotUsername.ExpiredStatus'
      },
      canAdd: false
    });
  });
});
