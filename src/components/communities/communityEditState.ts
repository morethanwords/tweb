import type {CommunityAddMode} from '@appManagers/utils/communities/communityAddMode';
import type {AvatarEditPayload} from '@components/avatarEdit';
import type {AppManagers} from '@lib/managers';
import noop from '@helpers/noop';

export const COMMUNITY_TITLE_MAX_LENGTH = 128;

export type CommunityEditState = {
  title: string,
  savedTitle: string,
  mode: CommunityAddMode,
  savedMode: CommunityAddMode,
  hasAvatarPreview: boolean
};

export type CommunityEditPermissions = {
  canEditInfo: boolean,
  canManageChats: boolean
};

export function hasCommunityEditChanges(
  options: CommunityEditState & CommunityEditPermissions
) {
  return (
    options.canEditInfo &&
    (
      options.title.trim() !== options.savedTitle ||
      options.hasAvatarPreview
    )
  ) || (
    options.canManageChats &&
    options.mode !== options.savedMode
  );
}

export function canSaveCommunityEdit(
  options: CommunityEditState & CommunityEditPermissions & {saving: boolean}
) {
  return hasCommunityEditChanges(options) &&
    (!options.canEditInfo || !!options.title.trim()) &&
    !options.saving;
}

export type CommunityAvatarUpload<TFile> = {
  file: TFile,
  video?: TFile,
  videoStartTs?: number
};

export async function saveCurrentCommunityAvatar<TFile>(options: {
  getPayload: () => {
    file: () => Promise<TFile>,
    video?: () => Promise<TFile>,
    videoStartTs?: number
  } | undefined,
  save: (upload: CommunityAvatarUpload<TFile>) => Promise<unknown>,
  clear: () => void
}) {
  const payload = options.getPayload();
  if(!payload) {
    return;
  }

  const [file, video] = await Promise.all([
    payload.file(),
    payload.video?.()
  ]);
  await options.save({
    file,
    video,
    videoStartTs: payload.videoStartTs
  });
  if(options.getPayload() === payload) {
    options.clear();
  }
}

/**
 * A group's or a channel's avatar as picked, on the screens that create or edit one: a video avatar whole - its
 * picture, its clip and its cover's moment. The screen keeps its pick
 */
export function saveChatAvatar(managers: Pick<AppManagers, 'appChatsManager'>, chatId: ChatId, payload: AvatarEditPayload) {
  return saveCurrentCommunityAvatar({
    getPayload: () => payload,
    save: (upload) => managers.appChatsManager.editPhoto(chatId, upload),
    clear: noop
  });
}

export type CommunityCreateState<TVisibility> = {
  title: string,
  visibility: TVisibility,
  mode: CommunityAddMode
};

export type SavedCommunityCreateState<TVisibility> = {
  title: string,
  visibility: TVisibility,
  mode?: CommunityAddMode
};

export function hasCommunityCreateChanges<TVisibility>(
  current: CommunityCreateState<TVisibility>,
  saved?: SavedCommunityCreateState<TVisibility>
) {
  return !saved ||
    current.title.trim() !== saved.title ||
    current.visibility !== saved.visibility ||
    current.mode !== saved.mode;
}

export async function saveCreatedCommunityFields<TVisibility>(options: {
  current: CommunityCreateState<TVisibility>,
  saved: SavedCommunityCreateState<TVisibility>,
  saveTitle: (title: string) => Promise<unknown>,
  saveVisibility: (visibility: TVisibility) => Promise<unknown>,
  saveMode: (mode: CommunityAddMode) => Promise<unknown>
}) {
  const title = options.current.title.trim();
  if(title !== options.saved.title) {
    await options.saveTitle(title);
    options.saved.title = title;
  }

  if(options.current.visibility !== options.saved.visibility) {
    await options.saveVisibility(options.current.visibility);
    options.saved.visibility = options.current.visibility;
  }

  if(options.current.mode !== options.saved.mode) {
    await options.saveMode(options.current.mode);
    options.saved.mode = options.current.mode;
  }
}
