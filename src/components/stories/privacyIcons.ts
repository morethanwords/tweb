import type {StoryPrivacyType} from '@appManagers/utils/stories/privacyType';
import type {LangPackKey} from '@lib/langPack';

export const STORY_PRIVACY_ICONS: {[key in StoryPrivacyType]: Icon} = {
  close: 'star_filled',
  contacts: 'newprivate_filled',
  public: 'newchannel_filled',
  selected: 'newgroup_filled'
};

export const STORY_PRIVACY_TITLES: {[key in Exclude<StoryPrivacyType, 'public'>]: LangPackKey} = {
  close: 'StoryPrivacyOptionCloseFriends',
  contacts: 'Contacts',
  selected: 'StoryPrivacyOptionSelectedContacts'
};
