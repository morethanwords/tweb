import {createSignal} from 'solid-js';
import shareUrlToPeers from '@components/popups/shareUrl';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {i18n} from '@lib/langPack';

export type GroupCallInviteLinks = {
  listener: string,
  speaker?: string
};

export default function showGroupCallInviteLinkBox(links: GroupCallInviteLinks) {
  const [canSpeak, setCanSpeak] = createSignal(!!links.speaker);
  const current = () => canSpeak() && links.speaker ? links.speaker : links.listener;

  shareUrlToPeers({
    url: current,
    multiSelect: true,
    toastKey: 'InviteLinkSentSingle',
    toastKeyForMany: 'InviteLinkSentMany',
    ...(links.speaker && {
      copyLangKey: () => canSpeak() ? 'VoiceChat.InviteLink.CopySpeakerLink' : 'VoiceChat.InviteLink.CopyListenerLink',
      option: () => (
        <Row class="popup-forward-footer-option">
          <Row.CheckboxField>
            <CheckboxFieldTsx checked={canSpeak()} onChange={setCanSpeak} />
          </Row.CheckboxField>
          <Row.Title>{i18n('VoiceChat.InviteLink.CanSpeak')}</Row.Title>
        </Row>
      )
    })
  });
}
