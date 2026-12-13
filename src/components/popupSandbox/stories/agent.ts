import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {defineStories} from '../registry';
import waitForElement, {clickWhenShown} from '../waitForElement';

// Fractional peer IDs cannot collide with real chats. Each opening gets fresh provider state.
let storyChats = 0;

const openConnect = async() => {
  const {default: showAgentConnectPopup} = await import('@components/popups/agentConnect');
  showAgentConnectPopup({peerId: -(++storyChats + .5) as PeerId, account: getCurrentAccount()});
};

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

// The sandbox already reloads on edits. Stop popup updates propagating through this story to the app root.
if(import.meta.hot) import.meta.hot.accept();
