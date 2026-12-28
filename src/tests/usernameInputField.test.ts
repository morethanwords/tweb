// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let UsernameInputField: typeof import('@components/usernameInputField')['UsernameInputField'];
beforeAll(async() => {
  stubBrowserGlobals();
  ({UsernameInputField} = await import('@components/usernameInputField'));
}, 60e3);

function create(checkUsername: (...args: any[]) => Promise<boolean>) {
  const field = new UsernameInputField({
    label: 'SetUrlPlaceholder',
    name: 'link',
    plainText: true,
    listenerSetter: new ListenerSetter(),
    availableText: 'Link.Available',
    invalidText: 'Link.Invalid',
    takenText: 'Link.Taken',
    peerId: (300 as ChatId).toPeerId(true),
    head: 't.me/'
  }, {appChatsManager: {checkUsername}} as any);
  field.setOriginalValue('t.me/', true);
  return field;
}

function type(field: InstanceType<typeof UsernameInputField>, value: string) {
  field.setValueSilently(value);
  field.input.dispatchEvent(new Event('input'));
}

describe('the public link field', () => {
  test.each([
    ['USERNAME_INVALID', 'Link.Invalid'],
    ['USERNAME_OCCUPIED', 'Link.Taken'],
    ['USERNAME_PURCHASE_AVAILABLE', 'Link.Taken'],
    ['CHANNELS_ADMIN_PUBLIC_TOO_MUCH', 'LimitReached'],
    ['FLOOD_WAIT_300', 'Error.AnError']
  ])('says what is wrong on %s', async(type_, text) => {
    const field = create(() => Promise.reject({type: type_}));
    type(field, 't.me/mychannel');
    await vi.waitFor(() => expect(field.input.classList.contains('error')).toBe(true));
    expect(field.container.textContent).toContain(text);
  });

  test.each([
    ['a name typed after the prefix', 't.me/mychannel'],
    ['a name pasted over the whole field', 'mychannel'],
    ['a full link pasted over the whole field', 'https://t.me/mychannel'],
    ['a full link pasted after the prefix', 't.me/https://t.me/mychannel'],
    ['the prefix losing its last character', 't.memychannel'],
    ['the prefix losing a character inside', 't.m/mychannel']
  ])('reads the whole name from %s', (_, value) => {
    const field = create(() => Promise.resolve(true));
    field.setValueSilently(value);
    expect(field.getValue()).toBe('mychannel');
    expect(field.value).toBe('t.me/mychannel');
  });

  test('takes the first letter of a name typed over the whole field, the same as the prefix begins with', () => {
    const field = create(() => Promise.resolve(true));
    field.setValueSilently('t');
    expect(field.getValue()).toBe('t');
    expect(field.value).toBe('t.me/t');
  });

  test('has no name when the prefix itself is being erased', () => {
    const field = create(() => Promise.resolve(true));
    field.setValueSilently('t.m');
    expect(field.getValue()).toBe('');
    expect(field.value).toBe('t.me/');
  });
});
