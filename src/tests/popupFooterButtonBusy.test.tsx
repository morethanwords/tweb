/*
 * A footer button busy with what it started shows a spinner over its label - and says it is busy to a screen reader,
 * which the spinner does not
 */
import {createSignal} from 'solid-js';
import {closePopups, settlePopups} from '@/tests/mocks/popupTimers';
import PopupElement, {createPopup} from '@components/popups/indexTsx';

afterEach(closePopups);

test('a footer button busy by its caller\'s state says so while it is', async() => {
  vi.useFakeTimers();
  const [pending, setPending] = createSignal(false);
  createPopup(() => (
    <PopupElement>
      <PopupElement.Body>body</PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton langKey="OK" pending={pending()} />
      </PopupElement.Footer>
    </PopupElement>
  ));
  await settlePopups();
  const button = document.querySelector('.popup-footer-button');

  expect(button.getAttribute('aria-busy')).toBeNull();
  setPending(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  setPending(false);
  expect(button.getAttribute('aria-busy')).toBeNull();
});
