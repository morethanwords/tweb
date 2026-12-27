import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import rootScope from '@lib/rootScope';
import {AvatarNewTsx} from '@components/avatarNew';
import {IconTsx} from '@components/iconTsx';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import MediaHeader from '@components/mediaHeader';
import I18n, {LangPackKey} from '@lib/langPack';
import type {BotMediaAccess} from '@appManagers/appBotsManager';

import css from '@components/popups/webAppLocationAccess.module.scss';

// what a mini app asks for: its location, or its camera and / or microphone (`media`, the kinds asked for)
export type WebAppAccessKind = {media?: never} | {media: (keyof BotMediaAccess)[]};

function getAccessTexts(kind: WebAppAccessKind): {icon: Icon, text: LangPackKey, label: LangPackKey} {
  if(!kind.media) {
    return {icon: 'location', text: 'BotLocationAccessText', label: 'AccDescr.LocationAccess'};
  }

  const camera = kind.media.includes('camera'), microphone = kind.media.includes('microphone');
  if(camera && microphone) {
    return {icon: 'camera', text: 'BotMediaAccess.CameraMicrophone', label: 'AccDescr.MediaAccess'};
  }

  return camera ?
    {icon: 'camera', text: 'BotMediaAccess.Camera', label: 'AccDescr.CameraAccess'} :
    {icon: 'microphone', text: 'BotMediaAccess.Microphone', label: 'AccDescr.MicrophoneAccess'};
}

export default function showWebAppAccessPopup(options: {
  botId: PeerId,
  onFinish: (result: boolean) => void
} & WebAppAccessKind) {
  const {botId} = options;
  const texts = getAccessTexts(options);
  let finished = false;
  const finish = (result: boolean) => {
    finished = true;
    options.onFinish(result);
  };

  createPopup(() => (
    <PopupElement
      class={css.popup}
      containerProps={{'aria-label': I18n.format(texts.label, true)}}
      closable
      holdPresses
      onClose={() => !finished && options.onFinish(false)}
    >
      <PopupElement.Body>
        <div class={/* @once */ css.graph}>
          <div class={/* @once */ css.avatarWrap}>
            <AvatarNewTsx
              peerId={rootScope.myId}
              size={64}
            />
            <div class={/* @once */ css.accessIcon}>
              <IconTsx icon={texts.icon} />
            </div>
          </div>
          <IconTsx icon="next" />
          <AvatarNewTsx
            peerId={botId}
            size={64}
          />
        </div>

        <MediaHeader.Subtitle>
          <I18nTsx
            key={texts.text}
            args={[
              <PeerTitleTsx peerId={botId} />,
              <PeerTitleTsx peerId={botId} />
            ]}
          />
        </MediaHeader.Subtitle>
        {/* the frame is given the camera or the microphone as it loads (Telegram Web A) */}
        {options.media && (
          <MediaHeader.Subtitle class={/* @once */ css.note}>
            <I18nTsx key="BotMediaAccess.ReloadNote" />
          </MediaHeader.Subtitle>
        )}
      </PopupElement.Body>
      <PopupElement.Buttons>
        <PopupElement.Button langKey="Allow" callback={() => finish(true)} />
        <PopupElement.Button langKey="Decline" cancel callback={() => finish(false)} />
      </PopupElement.Buttons>
    </PopupElement>
  ));
}
