import type {TextWithEntities} from '@layer';
import {toast, toastNew} from '@components/toast';
import {ENHANCE_MIN_BUSY} from '@components/chat/dictation/enhance/controller';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';

type ControlModule = typeof import('@components/chat/dictation/enhance/control');
let createEnhanceControl: ControlModule['default'];
let showEnhanceFailure: ControlModule['showEnhanceFailure'];
let contextMenuController: typeof import('@helpers/contextMenuController')['default'];

vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/emojiDocumentIcon', () => ({default: vi.fn(() => document.createElement('span'))}));
vi.mock('@components/popups/aiEditorPopup', () => ({openAiEditorPopup: vi.fn()}));

const text = (value: string): TextWithEntities.textWithEntities => ({_: 'textWithEntities', text: value, entities: []});

function mount(initial = 'hello', tones: any[] = [], onPopupOpen?: () => () => void, refuses?: () => boolean) {
  let current = text(initial);
  const compose = vi.fn();
  const control = createEnhanceControl({
    onPopupOpen,
    refuses,
    getText: () => current,
    applyText: async(next) => void (current = next),
    setBusy: () => {},
    peerId: 1 as PeerId,
    managers: {aiTonesManager: {composeMessageWithAi: compose, getTones: async() => tones}} as any
  });
  document.body.append(control.element);
  const [main, chevron, revert] = [...control.element.querySelectorAll<HTMLElement>('[role="button"], button')];
  const label = () => main.querySelector('[dir="auto"]').textContent;
  return {control, compose, main, chevron, revert, label, setText: (value: string) => current = text(value)};
}

describe('the Enhance control', () => {
  // * the module's graph wants the browser APIs jsdom lacks on import
  beforeAll(async() => {
    stubBrowserGlobals();
    installLocalStrings();
    ({default: createEnhanceControl, showEnhanceFailure} = await import('@components/chat/dictation/enhance/control'));
    ({default: contextMenuController} = await import('@helpers/contextMenuController'));
  }, 60_000);

  // * the menu is the app's one at a time: what a test opened is closed before its DOM goes, never left to the next
  afterEach(async() => {
    vi.useRealTimers();
    contextMenuController.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.body.replaceChildren();
  });

  const openMenu = async(chevron: HTMLElement) => {
    chevron.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.waitFor(() => expect(contextMenuController.isOpened() && document.querySelector('.btn-menu.active')).toBeTruthy());
  };

  const chooseAllStyles = async(chevron: HTMLElement) => {
    await openMenu(chevron);
    const row = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => item.textContent.includes('All Styles'));
    row.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
  };

  test('a named group: the main part says Enhance, the chevron "Select Style", the revert "Undo" and is hidden at first', () => {
    const {control, label, chevron, revert} = mount();
    expect(control.element.getAttribute('role')).toBe('group');
    expect(control.element.getAttribute('aria-label')).toBe('Enhance');
    expect(label()).toBe('Enhance');
    expect(chevron.getAttribute('aria-label')).toBe('Select Style');
    expect(chevron.getAttribute('aria-haspopup')).toBe('menu');
    expect(revert.getAttribute('aria-label')).toBe('Undo');
    expect(revert.hidden).toBe(true);
  });

  test('busy while the server works ("Enhancing…", aria-busy, nothing pressable); then the revert comes', async() => {
    vi.useFakeTimers();
    const {control, compose, main, chevron, revert, label} = mount();
    compose.mockResolvedValue({ok: true, data: {resultText: text('Hello.')}});
    main.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.advanceTimersByTimeAsync(0);
    expect(label()).toBe('Enhancing…');
    expect(control.element.getAttribute('aria-busy')).toBe('true');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(chevron.getAttribute('aria-disabled')).toBe('true');

    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
    expect(label()).toBe('Enhance');
    expect(control.element.hasAttribute('aria-busy')).toBe(false);
    expect(revert.hidden).toBe(false);
    expect(revert.hasAttribute('aria-disabled')).toBe(false);

    control.reset();
    expect(revert.hidden).toBe(true);
  });

  // * a component's result may be a function of its node (a hot-reloadable component's is): put in by Solid, never as text
  test('a tone\'s emoji in the menu is its icon, whatever its component hands back', async() => {
    const {default: EmojiDocumentIcon} = await import('@components/emojiDocumentIcon');
    const emoji = document.createElement('span');
    emoji.className = 'tone-emoji';
    vi.mocked(EmojiDocumentIcon).mockImplementation((() => () => emoji) as any);
    const tone = {_: 'aiComposeTone', pFlags: {}, id: 7, access_hash: 1, slug: 'formal', title: 'Formal', emoji_id: '5'};
    const {chevron} = mount('hello', [tone]);
    await openMenu(chevron);
    const row = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => item.textContent.includes('Formal'));
    expect(row).toBeDefined();
    expect(row.querySelector('.btn-menu-item-icon .tone-emoji')).toBe(emoji);
    expect(row.textContent).not.toContain('function');
  });

  test('All Styles tells the owner the AI editor opens, and hands the popup what to call once it closes', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    const release = vi.fn();
    const onPopupOpen = vi.fn(() => release);
    const {chevron} = mount('hello', [], onPopupOpen);
    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(openAiEditorPopup).toHaveBeenCalled());
    expect(onPopupOpen).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openAiEditorPopup).mock.calls[0][0].onClose).toBe(release);
    expect(release).not.toHaveBeenCalled();
  });

  test('All Styles after a style gives the editor the text before the first style, with the managers of the text\'s account', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    vi.useFakeTimers();
    const {control, compose, main, chevron, setText} = mount('so um hello');
    compose.mockResolvedValue({ok: true, data: {resultText: text('Hello.')}});
    main.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
    vi.useRealTimers();
    setText('Hello. See you soon.');
    control.refresh();

    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(openAiEditorPopup).toHaveBeenCalled());
    const [props] = vi.mocked(openAiEditorPopup).mock.calls[0];
    expect(props.text.text).toBe('so um hello');
    expect(props.managers.aiTonesManager.composeMessageWithAi).toBe(compose);
  });

  test('All Styles while the owner refuses the text (a medium still uploading): the AI editor does not open', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    const onPopupOpen = vi.fn(() => () => {});
    const refuses = vi.fn(() => true);
    const {chevron} = mount('hello', [], onPopupOpen, refuses);
    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(refuses).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openAiEditorPopup).not.toHaveBeenCalled();
    expect(onPopupOpen).not.toHaveBeenCalled();
  });

  test('an All Styles open still loading when the control starts to leave never opens', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    const onPopupOpen = vi.fn(() => () => {});
    const {control, chevron} = mount('hello', [], onPopupOpen);
    await chooseAllStyles(chevron);
    void control.leave();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openAiEditorPopup).not.toHaveBeenCalled();
    expect(onPopupOpen).not.toHaveBeenCalled();
  });

  test('its style menu closes as the control starts to leave, and as it is torn down', async() => {
    const first = mount();
    await openMenu(first.chevron);
    void first.control.leave();
    expect(contextMenuController.isOpened()).toBe(false);

    const second = mount();
    await openMenu(second.chevron);
    second.control.dispose();
    expect(contextMenuController.isOpened()).toBe(false);
  });

  test('hidden for a while (the live card\'s recording resumed) while its menu is still being made: the menu never shows', async() => {
    let release: () => void;
    const getTones = vi.fn(async() => []);
    const control = createEnhanceControl({
      getText: () => text('hello'),
      applyText: async() => {},
      setBusy: () => {},
      peerId: 1 as PeerId,
      managers: {aiTonesManager: {composeMessageWithAi: vi.fn(), getTones}} as any
    });
    document.body.append(control.element);
    const chevron = control.element.querySelectorAll<HTMLElement>('[role="button"], button')[1];
    getTones.mockImplementationOnce(() => new Promise((resolve) => release = () => resolve([])));
    chevron.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.waitFor(() => expect(release).toBeDefined());
    control.closeMenu();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(contextMenuController.isOpened()).toBe(false);
    expect(document.querySelector('.btn-menu')).toBeNull();

    await openMenu(chevron);
    control.closeMenu();
    expect(contextMenuController.isOpened()).toBe(false);
  });

  test('a menu another control opened stays open when this one goes', async() => {
    const other = mount();
    const {control} = mount();
    await openMenu(other.chevron);
    control.dispose();
    expect(contextMenuController.isOpened()).toBe(true);
  });

  test('with no text there is nothing to press', () => {
    const {control, main, chevron, setText} = mount('');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(chevron.getAttribute('aria-disabled')).toBe('true');
    setText('words');
    control.refresh();
    expect(main.hasAttribute('aria-disabled')).toBe(false);
  });

  test('the daily limit says so with Android\'s title and text; anything else is the app\'s error', () => {
    showEnhanceFailure('limit');
    const content = vi.mocked(toast).mock.calls[0][0] as DocumentFragment;
    const box = document.createElement('div');
    box.append(content);
    expect(box.querySelector('strong').textContent).toBe('Daily Limit Reached');
    expect(box.textContent).toContain('Telegram Premium');
    expect(box.textContent).toContain('50x');

    showEnhanceFailure('error');
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });
});
