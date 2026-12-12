import {StoryPrivacyType} from '@appManagers/utils/stories/privacyType';

export type StorySettings = {
  peerType?: 'channel' | 'group',
  privacyType: StoryPrivacyType,
  everyoneExcept: PeerId[],
  contactsExcept: PeerId[],
  closeFriends: PeerId[],
  selectedContacts: PeerId[],
  hideFrom: PeerId[],
  allowScreenshots: boolean,
  keepOnPage: boolean
};

export type StorySettingsSaveResult = {
  saved: boolean,
  /** Confirmed writes, also returned when a later step fails. */
  applied: Partial<StorySettings>
};
