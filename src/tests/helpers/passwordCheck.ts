import pause from '@helpers/schedulers/pause';

export const AUTHORIZATION = {_: 'auth.authorization', user: {_: 'user', id: 1}};

export async function flush() {
  for(let i = 0; i < 3; ++i) {
    await pause(0);
  }
}

export async function submitPassword(container: HTMLElement, password: string) {
  container.querySelector<HTMLInputElement>('input.input-field-input').value = password;
  container.querySelector<HTMLButtonElement>('button.btn-primary').click();
  await flush();
}

export function buttonText(container: HTMLElement) {
  return container.querySelector('button.btn-primary').textContent;
}

export function checkWithSpentFirstSrp(_password: string, state: {srp_id: number}) {
  return state.srp_id === 1 ?
    Promise.reject({type: 'SRP_ID_INVALID', code: 400}) :
    Promise.resolve(AUTHORIZATION);
}
