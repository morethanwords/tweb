// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import clearPopups from '@/tests/helpers/clearPopups';

type Field = InstanceType<typeof import('@components/inputField')['default']>;

const mocks = vi.hoisted(() => ({fields: [] as Field[]}));

vi.mock('@components/inputField', async(importOriginal) => {
  const original = await importOriginal<typeof import('@components/inputField')>();
  return {
    ...original,
    default: class extends original.default {
      constructor(options?: ConstructorParameters<typeof original.default>[0]) {
        super(options);
        mocks.fields.push(this);
      }
    }
  };
});
vi.mock('@components/chat/inputEditor/plainField', () => ({default: () => ({destroy: () => {}})}));

let rootScope: typeof import('@lib/rootScope')['default'];
let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups'];
let showChecklistPopup: typeof import('@components/popups/checklist')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  rootScope = (await import('@lib/rootScope')).default;
  ({default: PopupElement, destroyPopups} = await import('@components/popups/indexTsx'));
  showChecklistPopup = (await import('@components/popups/checklist')).default;
}, 120_000);

afterEach(async() => {
  await clearPopups(destroyPopups);
  mocks.fields.length = 0;
});

async function openChecklist(
  fieldCount: number,
  appConfig: object = {},
  options: Partial<Parameters<typeof showChecklistPopup>[0]> = {}
) {
  PopupElement.MANAGERS = rootScope.managers = {apiManager: {getAppConfig: async() => appConfig}} as any;
  showChecklistPopup({chat: {peerId: 5, getMessageSendingParams: () => ({peerId: 5})} as any, ...options});
  await vi.waitFor(() => expect(mocks.fields.length).toBe(fieldCount), 5000);
}

const canConfirm = () => !document.querySelector<HTMLButtonElement>('.popup-header .btn-primary')!.disabled;

describe('a new checklist can be created', () => {
  test.each<[string, object, number, number]>([
    ['as the other clients have them', {}, 32, 64],
    ['as the server says', {todo_title_length_max: 12, todo_item_length_max: 20}, 12, 20]
  ])('with a title and a task up to their limits, %s', async(_name, appConfig, titleMax, taskMax) => {
    await openChecklist(2, appConfig);
    const [title, task] = mocks.fields;

    title.value = 'a'.repeat(titleMax);
    task.value = 'a'.repeat(taskMax);
    expect(canConfirm()).toBe(true);

    title.value = 'a'.repeat(titleMax + 1);
    expect(canConfirm()).toBe(false);

    title.value = 'a';
    task.value = 'a'.repeat(taskMax + 1);
    expect(canConfirm()).toBe(false);
  });

  test('with an emoji counted as one character, as the fields count it', async() => {
    await openChecklist(2, {todo_title_length_max: 32, todo_item_length_max: 64});
    const [title, task] = mocks.fields;
    title.value = '😀'.repeat(32);
    task.value = '😀'.repeat(64);
    expect(canConfirm()).toBe(true);
  });
});

describe('a checklist sent with a title over the limit', () => {
  const editMessage = {
    media: {
      todo: {
        pFlags: {},
        title: {text: 'a'.repeat(33), entities: []},
        list: [{id: 1, title: {text: 'a', entities: []}}]
      }
    }
  } as any;

  test('says so as it is opened to be edited, and can be saved once the title is shortened', async() => {
    await openChecklist(2, {}, {editMessage});
    const [title] = mocks.fields;
    expect(title.container.textContent).toContain('(-1)');
    expect(canConfirm()).toBe(false);

    title.value = 'a'.repeat(32);
    expect(canConfirm()).toBe(true);
  });

  test('takes new tasks as it is', async() => {
    await openChecklist(3, {}, {editMessage, appending: true});
    mocks.fields[2].value = 'b';
    expect(canConfirm()).toBe(true);
  });
});
