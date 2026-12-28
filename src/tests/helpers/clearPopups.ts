import pause from '@helpers/schedulers/pause';

/** `destroyPopups` is taken from the test: what the popups import may be mocked there first */
export default async function clearPopups(destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups']) {
  destroyPopups();
  // * the closing ends on a timer
  await pause(300);
  document.body.replaceChildren();
}
