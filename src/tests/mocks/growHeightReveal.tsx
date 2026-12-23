import {JSX, Show} from 'solid-js';

/**
 * `@helpers/solid/animations` without its height animation, which does not run in jsdom: a reveal's content is there
 * while `when` holds. `vi.mock('@helpers/solid/animations', () => import('@/tests/mocks/growHeightReveal'))`
 */
export function GrowHeightReveal(props: {when: unknown, children: JSX.Element}) {
  return <Show when={props.when}>{props.children}</Show>;
}
