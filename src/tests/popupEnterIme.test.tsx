/*
 * A popup that confirms on Enter does not take the Enter that confirms an IME's candidate: WebKit reports it with
 * isComposing already false and the key code 229. Nor does it lay the page out for a key that does not confirm it.
 */
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, Mock, test, vi} from 'vitest';
import {closePopups, settlePopups} from '@/tests/mocks/popupTimers';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import pressKey from '@/tests/helpers/pressKey';

async function openPopup() {
  const confirm = vi.fn();
  const button = document.createElement('button');
  button.addEventListener(CLICK_EVENT_NAME, confirm);
  createPopup(() => (
    <PopupElement btnConfirmOnEnter={() => button}>
      <PopupElement.Body>body</PopupElement.Body>
    </PopupElement>
  ));
  await settlePopups();
  return confirm;
}

const pressEnter = (keyCode: number) => pressKey(document.body, 'Enter', {keyCode});

describe('a popup that confirms on Enter', () => {
  let confirm: Mock;

  // * a popup answers Enter only while it is drawn, and jsdom lays nothing out
  beforeAll(() => {
    Element.prototype.checkVisibility = () => true;
  });

  afterAll(() => {
    delete Element.prototype.checkVisibility;
  });

  beforeEach(async() => {
    vi.useFakeTimers();
    confirm = await openPopup();
  });

  afterEach(closePopups);

  test('confirms on Enter', () => {
    pressEnter(13);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  test('does not confirm on the Enter of an IME', () => {
    pressEnter(229);
    expect(confirm).not.toHaveBeenCalled();
  });

  // * whether it is drawn takes laying the page out: a field of the popup would pay for it on every key typed into it
  test('asks whether it is drawn only of the key that confirms it', () => {
    const checkVisibility = vi.spyOn(Element.prototype, 'checkVisibility');
    try {
      pressKey(document.body, 'a', {keyCode: 65});
      pressKey(document.body, 'Shift', {keyCode: 16});
      pressKey(document.body, 'ArrowDown', {keyCode: 40});
      expect(checkVisibility).not.toHaveBeenCalled();

      pressEnter(13);
      expect(checkVisibility).toHaveBeenCalled();
    } finally {
      checkVisibility.mockRestore();
    }
  });
});
