import pause from '@helpers/schedulers/pause';

/**
 * What the screens that check the 2FA password (the sign-in card, Settings > Two-Step Verification) are tested with.
 * The language pack is not loaded in tests: i18n shows its keys
 */

export const AUTHORIZATION = {_: 'auth.authorization', user: {_: 'user', id: 1}};

/** The turns a check and its answer take to show */
export async function flush() {
  for(let i = 0; i < 3; ++i) {
    await pause(0);
  }
}

/** Types the password into the screen's field and presses its button */
export async function submitPassword(container: HTMLElement, password: string) {
  container.querySelector<HTMLInputElement>('input.input-field-input').value = password;
  container.querySelector<HTMLButtonElement>('button.btn-primary').click();
  await flush();
}

export function buttonText(container: HTMLElement) {
  return container.querySelector('button.btn-primary').textContent;
}

/**
 * A server that has spent the SRP parameters of the state with `srp_id` 1: a check made with them fails with
 * `SRP_ID_INVALID`, one with any newer state signs in
 */
export function checkWithSpentFirstSrp(_password: string, state: {srp_id: number}) {
  return state.srp_id === 1 ?
    Promise.reject({type: 'SRP_ID_INVALID', code: 400}) :
    Promise.resolve(AUTHORIZATION);
}
