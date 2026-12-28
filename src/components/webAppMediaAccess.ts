import showWebAppAccessPopup from '@components/popups/webAppLocationAccess';
import {toastNew} from '@components/toast';
import noop from '@helpers/noop';
import type {BotFrameAccess, BotMediaAccess} from '@appManagers/appBotsManager';
import type {TelegramWebViewMediaAccessState} from '@types';
import type TelegramWebView from '@components/telegramWebView';
import type {LangPackKey} from '@lib/langPack';
import type {AppManagers} from '@lib/managers';

type MediaKind = keyof BotMediaAccess;

const MEDIA_KINDS: MediaKind[] = ['camera', 'microphone'];
// * the location is held back the same way: a frame given it reads it once the site itself may, whatever the user decided
// * for this bot. It is asked about by itself (`web_app_request_location`), and the answer needs no reload to reach the app
const FRAME_KINDS: (keyof BotFrameAccess)[] = [...MEDIA_KINDS, 'geolocation'];
const REVOKED_KEYS: Record<keyof BotFrameAccess, LangPackKey> = {
  camera: 'BotMediaAccess.CameraRevoked',
  microphone: 'BotMediaAccess.MicrophoneRevoked',
  geolocation: 'BotMediaAccess.LocationRevoked'
};
const DEVICE_KINDS: Record<MediaKind, MediaDeviceKind> = {
  camera: 'videoinput',
  microphone: 'audioinput'
};

// A mini app's camera and microphone, as Telegram Web A gives them: the frame's `allow` attribute is the only thing that
// holds a page back, and a browser applies it when the frame loads a document. So a kind the user allows reaches the app
// after a reload (`reload_required`), and one taken back restarts the app at once: the browser cannot stop a capture the
// frame already has. The SDK asks whatever version it is told: it sends `web_app_check_media_access` as it starts and
// puts its own getUserMedia in front of the browser's once the answer says `supported`.
export default function createWebAppMediaAccess(options: {
  botId: BotId,
  managers: AppManagers,
  sendEvent: TelegramWebView['dispatchWebViewEvent'],
  // the frame's `allow` is to be set again from `getAllowFeatures`, for the next document it loads
  onAllowChanged: () => void,
  restart: () => void,
  onReloadRequired: (required: boolean) => void
}) {
  const {botId, managers} = options;
  let access: BotFrameAccess = {};
  // what the frame's current document was loaded with
  let applied: BotFrameAccess = {};
  let unavailable: MediaKind[] = [];
  let isRequestPending = false;

  const isReloadRequired = () => MEDIA_KINDS.some((kind) => access[kind] && !applied[kind]);

  const getStatus = (kind: MediaKind): TelegramWebViewMediaAccessState['camera'] => {
    if(unavailable.includes(kind)) return 'unavailable';
    const granted = access[kind];
    if(granted === undefined) return 'not_requested';
    return granted ? 'granted' : 'denied';
  };

  const getState = (): TelegramWebViewMediaAccessState => ({
    camera: getStatus('camera'),
    microphone: getStatus('microphone'),
    reload_required: isReloadRequired()
  });

  const updateUnavailable = () => {
    navigator.mediaDevices?.enumerateDevices().then((devices) => {
      // an empty list is a browser hiding its devices, not a device without them
      unavailable = devices.length ?
        MEDIA_KINDS.filter((kind) => !devices.some((device) => device.kind === DEVICE_KINDS[kind])) :
        [];
    }, () => {});
  };

  const mediaDevices = navigator.mediaDevices;
  if(mediaDevices) {
    updateUnavailable();
    mediaDevices.addEventListener('devicechange', updateUnavailable);
  } else {
    unavailable = MEDIA_KINDS.slice();
  }

  const getAllowFeatures = () => FRAME_KINDS.filter((kind) => access[kind]).map((kind) => kind + ';');

  const markApplied = () => {
    applied = {...access};
    options.onReloadRequired(false);
  };

  const onAccessChanged = (newAccess: BotFrameAccess) => {
    const previous = access;
    access = newAccess;
    if(FRAME_KINDS.every((kind) => previous[kind] === access[kind])) {
      return;
    }

    options.onAllowChanged();
    // * a kind allowed may be in the frame without its `iframe_ready` (a page of the app that has no SDK), so any one
    // * taken back restarts the app, a request on the way or not (Telegram Web A)
    const revoked = FRAME_KINDS.filter((kind) => previous[kind] && !access[kind]);
    if(revoked.length) {
      options.restart();
      toastNew({langPackKey: revoked.length > 1 ? 'BotMediaAccess.CameraMicrophoneRevoked' : REVOKED_KEYS[revoked[0]]});
      return;
    }

    if(isRequestPending || MEDIA_KINDS.every((kind) => previous[kind] === access[kind])) {
      return;
    }

    options.onReloadRequired(isReloadRequired());
    options.sendEvent('media_access_changed', getState());
  };

  return {
    // before the frame is made: its first document is loaded with what the bot is allowed
    load: async() => {
      access = await managers.appBotsManager.getBotFrameAccess(botId) ?? {};
      applied = {...access};
    },
    getAllowFeatures,
    markApplied,
    isReloadRequired,
    onAccessChanged,
    check: () => {
      options.sendEvent('media_access_checked', {supported: true, ...getState()});
    },
    // answered with exactly one `media_access_requested`; only the kinds never decided are asked about (Telegram for iOS)
    request: (requested: BotMediaAccess) => {
      const kinds = MEDIA_KINDS.filter((kind) => requested[kind] && getStatus(kind) === 'not_requested');
      if(isRequestPending || !kinds.length) {
        options.sendEvent('media_access_requested', getState());
        return;
      }

      isRequestPending = true;
      showWebAppAccessPopup({
        botId: botId.toPeerId(false),
        media: kinds,
        onFinish: (granted) => {
          const decision: BotMediaAccess = {};
          kinds.forEach((kind) => decision[kind] = granted);
          access = {...access, ...decision};
          isRequestPending = false;
          options.onAllowChanged();
          options.onReloadRequired(isReloadRequired());
          options.sendEvent('media_access_requested', getState());
          // * kept as the location's is; the bot's profile and its other open apps follow from `bot_frame_access`
          managers.appBotsManager.setBotFrameAccess(botId, decision).catch(noop);
        }
      });
    },
    hasRequested: () => MEDIA_KINDS.some((kind) => access[kind] !== undefined),
    destroy: () => {
      mediaDevices?.removeEventListener('devicechange', updateUnavailable);
    }
  };
}
