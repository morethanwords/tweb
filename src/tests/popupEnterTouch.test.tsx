// @vitest-environment jsdom
// a window of its own: jsdom tells :focus-visible by listeners on the window, which the shared one loses between files
import {mobileEnv} from '@/tests/mocks/userAgent';
import {closePopups, countPopupsAsDrawn, settlePopups} from '@/tests/mocks/popupTimers';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@environment/touchSupport', () => ({default: true}));

const FIELD = '.field', CHECKBOX = '.checkbox', TIP = '.tip', CANCEL = '.popup-button:last-child', CLOSE = '.popup-close', BEHIND = '.behind';

describe('Enter in a popup on a touch screen', () => {
  const confirm = vi.fn(() => false);

  countPopupsAsDrawn();
  beforeEach(() => {
    const behind = document.createElement('button');
    behind.className = 'behind';
    document.body.append(behind);
  });
  afterEach(async() => {
    document.querySelector(BEHIND)!.remove();
    await closePopups();
  });

  it.each([
    {name: 'a laptop, from anywhere', selector: 'body', env: {}, times: 1},
    {name: 'a laptop, from a field', selector: FIELD, env: {}, times: 1},
    {name: 'a laptop, from a checkbox, which Enter does nothing to', selector: CHECKBOX, env: {}, times: 1},
    {name: 'a laptop, from a button inside, which answers it itself', selector: TIP, env: {}, times: 0},
    {name: 'a laptop, from Cancel, which answers it itself', selector: CANCEL, env: {}, times: 0},
    {name: 'a laptop, from Close, which answers it itself', selector: CLOSE, env: {}, times: 0},
    {name: 'a laptop, from a button the popup covers, which is not pressed', selector: BEHIND, env: {}, times: 1},
    {name: 'a phone with a keyboard, from anywhere', selector: 'body', env: {isMobile: true}, times: 1},
    {name: 'a phone, from a field: its on-screen keyboard is put away with Enter', selector: FIELD, env: {isMobile: true}, times: 0},
    {name: 'an iPad, from a field', selector: FIELD, env: {isAppleMobile: true}, times: 0}
  ])('$name: confirms $times times', async({selector, env, times}) => {
    Object.assign(mobileEnv, {isMobile: false, isAppleMobile: false}, env);
    confirm.mockClear();
    vi.useFakeTimers();
    createPopup(() => (
      <PopupElement>
        <PopupElement.Header><PopupElement.CloseButton /></PopupElement.Header>
        <PopupElement.Body>
          <input class="field" />
          <input class="checkbox" type="checkbox" />
          <button class="tip">10%</button>
        </PopupElement.Body>
        <PopupElement.Buttons>
          <PopupElement.Button langKey="OK" confirm callback={confirm} />
          <PopupElement.Button langKey="Cancel" cancel />
        </PopupElement.Buttons>
      </PopupElement>
    ));
    await settlePopups();

    const target = document.querySelector<HTMLElement>(selector)!;
    pressKey(document.body, 'Tab');
    target.focus();
    const event = pressKey(target, 'Enter', {keyCode: 13});
    expect(confirm).toHaveBeenCalledTimes(times);
    // what does not confirm is left to the browser, which presses the button in focus
    expect(event.defaultPrevented).toBe(!!times);
  });
});
