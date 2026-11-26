import PopupElement from '@components/popups/indexTsx';

export const GROUP_CALL_POPUP_KIND = Symbol('group-call-popup');

/** Whether the group call's panel is open: there is one at a time, for the call in progress. */
export function isGroupCallPopupShown() {
  // one on its way out (its fade outlasts it) is not shown any more
  return PopupElement.getPopups(GROUP_CALL_POPUP_KIND).some((popup) => !popup.destroyed);
}
