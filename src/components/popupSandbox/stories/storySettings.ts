import {defineStories, PopupStory} from '@components/popupSandbox/registry';
import {toastNew} from '@components/toast';
import type {StorySettings} from '@components/popups/storySettings';
import rootScope from '@lib/rootScope';
import {storyItem as fixtureStory} from '@components/popupSandbox/fixtures';

let saved: Partial<StorySettings>;
let published: StorySettings;

const peerTypeStories = (['channel', 'group'] as const).map((peerType): Omit<PopupStory, 'group'> => ({
  id: `storySettings/${peerType}`,
  title: `Story Settings — a ${peerType}'s story`,
  open: async() => {
    const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
    showStorySettingsPopup({initial: {peerType}, onSave: () => {}});
  }
}));

defineStories('Stories', [
  ...peerTypeStories,
  {
    id: 'storySettings/hidden',
    title: 'Story Settings — hidden from some people',
    open: async(ctx) => {
      const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
      showStorySettingsPopup({initial: {hideFrom: [ctx.peer('private'), ctx.peer('bot')]}, onSave: () => {}});
    }
  },
  {
    id: 'storySettings',
    title: 'Story Settings',
    open: async() => {
      const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
      showStorySettingsPopup({
        initial: saved,
        onSave: (settings) => {
          saved = settings;
          toastNew({langPackKey: 'Saved'});
        }
      });
    }
  },
  {
    id: 'storySettings/published',
    title: 'Story Settings — published story',
    managers: (ctx) => ({
      appStoriesManager: {
        getPeerStories: () => ({stories: [fixtureStory]}),
        getStorySettings: () => published ?? {
          privacyType: 'contacts', everyoneExcept: [], contactsExcept: [ctx.peer('private')],
          closeFriends: [ctx.peer('private')], selectedContacts: [], hideFrom: [],
          allowScreenshots: false, keepOnPage: true
        },
        saveStorySettings: (_peerId: PeerId, _id: number, settings: StorySettings) => {
          published = settings;
          return {saved: true, applied: settings};
        }
      }
    }),
    open: async(ctx) => {
      const {showStorySettingsForStory} = await import('@components/popups/storySettings');
      const peerId = ctx.peer('self');
      const {stories} = await rootScope.managers.appStoriesManager.getPeerStories(peerId);
      const story = stories.find((story) => story._ === 'storyItem');
      if(!story) {
        toastNew({langPackKey: 'StorySettingsLoadError'});
        return;
      }
      await showStorySettingsForStory({peerId, storyId: story.id});
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
