import {afterEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import {AuthFlowContext, AuthFlowContextValue, CardSpec, useAuthFlow} from '@/pages/authFlow';

const SPEC: CardSpec = {name: 'password'};

let leaving = false;
const ctx = {
  navigate: vi.fn(),
  isLeaving: () => leaving
} as Partial<AuthFlowContextValue> as AuthFlowContextValue;

let dispose: () => void;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  leaving = false;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** A card of the flow, mounted: what `useAuthFlow` gave it */
function mountCard() {
  let flow: AuthFlowContextValue;
  function Card() {
    flow = useAuthFlow();
    return <div/>;
  }

  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => (
    <AuthFlowContext.Provider value={ctx}>
      <Card/>
    </AuthFlowContext.Provider>
  ), container);
  return flow;
}

describe('auth flow navigation', () => {
  it('takes the login to another card from a card that stands', () => {
    mountCard().navigate(SPEC);

    expect(ctx.navigate).toHaveBeenCalledWith(SPEC);
  });

  it('takes it nowhere from a card that has gone, as an answer that came after it would', () => {
    const flow = mountCard();
    dispose();
    dispose = undefined;

    flow.navigate(SPEC);

    expect(ctx.navigate).not.toHaveBeenCalled();
  });

  it('takes it nowhere once the screens are on their way out', () => {
    const flow = mountCard();
    leaving = true;

    flow.navigate(SPEC);

    expect(ctx.navigate).not.toHaveBeenCalled();
  });
});
