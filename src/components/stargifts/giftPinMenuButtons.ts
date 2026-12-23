import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';

/**
 * A gift's Pin and Unpin in its menu, of which the menu shows the one `isPinned` says is due as it opens - neither
 * while it is not known yet (`undefined`), so the rest of the menu never waits for it. Each asks for what it says
 * (`pin(pinned)`), whatever the gift is by then: the flags may change under an open menu (another pin answered)
 */
export function giftPinMenuButtons(
  isPinned: () => boolean | undefined,
  verify: () => boolean,
  pin: (pinned: boolean) => void
): ButtonMenuItemOptionsVerifiable[] {
  const item = (pinned: boolean): ButtonMenuItemOptionsVerifiable => ({
    icon: pinned ? 'pin' : 'unpin',
    text: pinned ? 'StarGiftPin' : 'StarGiftUnpin',
    verify: () => {
      const state = verify() ? isPinned() : undefined;
      return state !== undefined && state !== pinned;
    },
    onClick: () => pin(pinned)
  });

  return [item(true), item(false)];
}
