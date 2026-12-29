// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {JSX} from 'solid-js';
import createChatRequestsPlate from '@components/chat/requests';

const mocks = vi.hoisted(() => ({
  setHidden: vi.fn(),
  close: undefined as unknown as () => void
}));
vi.mock('@components/chat/topbarPlate', () => ({
  default: {
    PrimaryButton: (): JSX.Element => null,
    CloseButton: (props: {onClick: () => void}): JSX.Element => {
      mocks.close = props.onClick;
      return null;
    }
  },
  createTopbarPlate: ({render}: {render: () => JSX.Element}) => {
    render();
    return {setHidden: mocks.setHidden, destroy: () => {}};
  }
}));
vi.mock('@components/stackedAvatars', () => ({default: class {
  public container = document.createElement('div');
  public render() {}
}}));

const PEER_ID = (77).toPeerId(true);

function createChat(closedAt?: number) {
  const hideChatJoinRequests: {[peerId: PeerId]: number} = closedAt === undefined ? {} : {[PEER_ID]: closedAt};
  const chat: any = {
    appState: {hideChatJoinRequests},
    setAppState: (_: string, peerId: PeerId, value: number) => hideChatJoinRequests[peerId] = value
  };
  let pending = 0;
  const managers: any = {acknowledged: {appProfileManager: {
    getProfileByPeerId: async() => ({cached: true, result: {recent_requesters: pending ? [1] : [], requests_pending: pending}})
  }}};
  const plate = createChatRequestsPlate({} as any, chat, managers);
  const isShown = () => mocks.setHidden.mock.lastCall![0] === false;
  return {
    open: async(length: number) => {
      pending = length;
      (await (await plate.setPeerId(PEER_ID)).result)();
      return isShown();
    },
    update: async(length: number) => {
      (await plate.set(PEER_ID, length ? [(1).toPeerId()] : [], length))();
      return isShown();
    },
    close: () => {
      mocks.close();
      return isShown();
    }
  };
}

test.each(['open', 'update'] as const)('closed join requests are shown again by another number of them: %s', async(how) => {
  const chat = createChat();
  expect(await chat.open(3)).toBe(true);
  expect(chat.close()).toBe(false);

  expect(await chat[how](3)).toBe(false);
  expect(await chat[how](4)).toBe(true);
  // once shown, the number they were closed at is forgotten
  expect(await chat[how](3)).toBe(true);
});

test('requests closed and then answered are forgotten: as many new ones are shown', async() => {
  const chat = createChat();
  await chat.open(1);
  chat.close();

  expect(await chat.update(0)).toBe(false);
  expect(await chat.update(1)).toBe(true);
});

test('a time kept by the previous versions hides nothing', async() => {
  expect(await createChat(Date.now()).open(1)).toBe(true);
});
