import {describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  popups: [] as {kind: symbol, destroyed: boolean}[]
}));

vi.mock('@components/popups/indexTsx', () => ({
  default: {getPopups: (kind: symbol) => mocks.popups.filter((popup) => popup.kind === kind)}
}));

import {GROUP_CALL_POPUP_KIND, isGroupCallPopupShown} from '@components/groupCall/popupKind';

describe('isGroupCallPopupShown', () => {
  it('counts an open panel, not one on its way out or another kind', () => {
    mocks.popups = [];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: Symbol('other'), destroyed: false}];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: GROUP_CALL_POPUP_KIND, destroyed: true}];
    expect(isGroupCallPopupShown()).toBe(false);

    mocks.popups = [{kind: GROUP_CALL_POPUP_KIND, destroyed: true}, {kind: GROUP_CALL_POPUP_KIND, destroyed: false}];
    expect(isGroupCallPopupShown()).toBe(true);
  });
});
