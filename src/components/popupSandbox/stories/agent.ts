/*
 * The AI agent's Connect API Key popup: the provider list, the key page, and a key refused. It makes no manager
 * calls: connecting only waits, the key goes nowhere.
 */

import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {defineStories} from '../registry';
import waitForElement, {clickWhenShown} from '../waitForElement';

// * a provider connected here is kept for a chat of the story's own, a new one at each opening, which no chat of the
// * app can be (no peer's id has a fraction; the popup shows nothing of the chat): the app's agent chats keep their
// * providers, and every opening starts with all of them
let storyChats = 0;

const openConnect = async() => {
  const {default: showAgentConnectPopup} = await import('@components/popups/agentConnect');
  showAgentConnectPopup({peerId: -(++storyChats + .5) as PeerId, account: getCurrentAccount()});
};

/** the list, then its first provider picked the way a user picks it */
const openKeyPage = async() => {
  await openConnect();
  await clickWhenShown('.popup.active .row-clickable');
};

defineStories('AI agent', [
  {
    id: 'agentConnect',
    title: 'Connect API Key — providers',
    open: openConnect
  },
  {
    id: 'agentConnect/key',
    title: 'Connect API Key — the key for the first provider',
    open: openKeyPage
  },
  {
    id: 'agentConnect/invalid',
    title: 'Connect API Key — a key too short, refused',
    open: async() => {
      await openKeyPage();
      const input = await waitForElement<HTMLInputElement>('.popup.active input.input-field-input');
      if(!input) return;
      input.value = 'sk-ant';
      input.dispatchEvent(new Event('input', {bubbles: true}));
      await clickWhenShown('.popup.active .popup-footer-button:not(:disabled)');
    }
  }
]);

// The sandbox reloads on an edit anyway (watchForEdits). Accepting here keeps an edit of a popup this story imports
// from climbing through the story to the app's root once the sandbox has been opened on the dev server.
if(import.meta.hot) import.meta.hot.accept();
