import type {ShareTheme} from '@layer';
import debounce from '@helpers/schedulers/debounce';
import type {ShareThemeToSave} from '@components/popups/myQrCode/theme';

export const THEME_SAVE_DELAY = 700;
// A full-peer request started before the save can still return the previous theme after the save is confirmed.
export const LOCAL_THEME_HOLD = 10_000;

type LocalTheme = {
  shown: ShareTheme,
  /** When the save was confirmed; 0 while it is waiting or on its way */
  savedAt: number
};

const localThemes = new Map<string, LocalTheme>();

/** Android's own panel offers custom emoji only, so the server may not keep a plain one: this device goes on showing it */
const hasPlainEmoji = (theme: ShareTheme) => theme._ === 'shareThemeEmojiBackdrop' && !!theme.emojis?.some((emoji) => emoji._ === 'reactionEmoji');

const keyOf = (account: number, peerId: PeerId) => account + '_' + peerId;

export function getHeldTheme(account: number, peerId: PeerId, now = Date.now()): ShareTheme | undefined {
  const key = keyOf(account, peerId);
  const local = localThemes.get(key);
  if(!local) return;

  if(local.savedAt && now - local.savedAt > LOCAL_THEME_HOLD && !hasPlainEmoji(local.shown)) {
    localThemes.delete(key);
    return;
  }

  return local.shown;
}

export function clearHeldThemes() {
  localThemes.clear();
}

export type ThemeSaver = ReturnType<typeof createThemeSaver>;

export function createThemeSaver(options: {
  account: number,
  peerId: PeerId,
  save: (save: ShareThemeToSave) => Promise<unknown>,
  onError: (error: unknown) => void,
  delay?: number
}) {
  const {account, peerId, delay = THEME_SAVE_DELAY} = options;
  const key = keyOf(account, peerId);
  let pending: ShareThemeToSave | undefined;

  const sendHeld = (sending: ShareThemeToSave, local: LocalTheme | undefined) => {
    return options.save(sending).then(() => {
      if(local && localThemes.get(key) === local) local.savedAt = Date.now();
    }, (error) => {
      if(localThemes.get(key) === local && !hasPlainEmoji(sending.shown)) localThemes.delete(key);
      options.onError(error);
    });
  };

  const send = () => {
    sendLater.clearTimeout();
    if(!pending) return Promise.resolve();

    const sending = pending;
    pending = undefined;
    return sendHeld(sending, localThemes.get(key));
  };

  const sendLater = debounce(send, delay, false);

  return {
    schedule(save: ShareThemeToSave) {
      pending = save;
      localThemes.set(key, {shown: save.shown, savedAt: 0});
      sendLater();
    },

    cancel() {
      pending = undefined;
      sendLater.clearTimeout();
      const local = localThemes.get(key);
      if(local && !local.savedAt) localThemes.delete(key);
    },

    sendWhenReady(shown: ShareTheme, ready: Promise<ShareThemeToSave | undefined>) {
      pending = undefined;
      sendLater.clearTimeout();
      const local: LocalTheme = {shown, savedAt: 0};
      localThemes.set(key, local);
      const letGo = () => {
        if(localThemes.get(key) === local) localThemes.delete(key);
      };

      return ready.then((save) => {
        if(localThemes.get(key) !== local) return;
        if(!save) return letGo();
        local.shown = save.shown;
        return sendHeld(save, local);
      }, letGo);
    },

    flush: send,

    get hasPending() {
      return !!pending;
    }
  };
}
