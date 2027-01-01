import {JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import Button from '@components/buttonTsx';
import {StackedAvatarsTsx} from '@components/stackedAvatars';
import {i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {cnTopbarGroupCall} from '@components/chat/topbarGroupCall/topbarGroupCall.cn';

import '@components/chat/topbarGroupCall/topbarGroupCall.scss';

const AVATAR_SIZE = 36;

export const TopbarGroupCall = (props: {
  title?: string,
  participantsCount: number,
  participantPeerIds: PeerId[],
  actionButton: JSX.Element
}) => {
  return (
    <>
      <div class={cnTopbarGroupCall('-side')}>
        <Button.Icon icon="videochat" class="primary disable-hover" tabIndex={-1} aria-hidden="true" />
        <div class={cnTopbarGroupCall('-content')}>
          <div class={classNames(cnTopbarGroupCall('-title'), 'primary', 'text-bold', 'text-overflow-no-wrap')}>
            {/* the call's own title reads in its own direction, lined up with the plate */}
            {props.title ? <span dir="auto">{wrapEmojiText(props.title)}</span> : i18n('PeerInfo.Action.VoiceChat')}
          </div>
          <div class={classNames(cnTopbarGroupCall('-subtitle'), 'secondary', 'text-overflow-no-wrap')}>
            {i18n('VoiceChat.Status.Members', [props.participantsCount])}
          </div>
        </div>
      </div>
      <StackedAvatarsTsx peerIds={props.participantPeerIds} avatarSize={AVATAR_SIZE} />
      <div class={classNames(cnTopbarGroupCall('-side'), 'is-end')}>
        {props.actionButton}
      </div>
    </>
  );
};
