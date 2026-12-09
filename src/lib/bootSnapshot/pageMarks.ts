/*
 * What the app's screens put on the page that the boot snapshot (./index.ts) tells their state by: its reader, run
 * before any module, and its writer. Imports nothing.
 */

/** On the chat list's folders' container while its rows are held unseen till the folders are in (appDialogsManager) */
export const LIST_HELD_CLASS = 'is-list-held';

/** The sign-in screen's root (mountAuthFlow) */
export const AUTH_FLOW_ROOT_ID = 'auth-flow-root';

/** The header the left column wears while chats are selected, and while it fades out after (DialogsSelectionHeader) */
export const CHAT_LIST_SELECTION_HEADER_CLASS = 'chatlist-selection-header';
