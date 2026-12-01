/*
 * A popup that confirms on Enter does not take the Enter that confirms an IME's candidate: WebKit reports it with
 * isComposing already false and the key code 229.
 */
import {afterAll, afterEach, beforeAll, describe, expect, test, vi} from 'vitest';

vi.mock('@components/animationIntersector', () => ({
  default: {checkAnimations2: vi.fn()}
}));

import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';

const settle = async() => {
  await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(300);
};

async function openPopup() {
  const confirm = vi.fn();
  const button = document.createElement('button');
  button.addEventListener(CLICK_EVENT_NAME, confirm);
  createPopup(() => (
    <PopupElement btnConfirmOnEnter={() => button}>
      <PopupElement.Body>body</PopupElement.Body>
    </PopupElement>
  ));
  await settle();
  return confirm;
}

const pressEnter = (keyCode: number) => {
  const event = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
  Object.defineProperty(event, 'keyCode', {value: keyCode});
  document.body.dispatchEvent(event);
};

describe('a popup that confirms on Enter', () => {
  // * a popup answers Enter only while it is drawn, and jsdom lays nothing out
  beforeAll(() => {
    Element.prototype.checkVisibility = () => true;
  });

  afterAll(() => {
    delete Element.prototype.checkVisibility;
  });

  afterEach(async() => {
    PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());
    await settle();
    vi.useRealTimers();
  });

  test('confirms on Enter', async() => {
    vi.useFakeTimers();
    const confirm = await openPopup();
    pressEnter(13);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  test('does not confirm on the Enter of an IME', async() => {
    vi.useFakeTimers();
    const confirm = await openPopup();
    pressEnter(229);
    expect(confirm).not.toHaveBeenCalled();
  });
});
