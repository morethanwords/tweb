import {createMemo} from 'solid-js';
import {emojiFingerprint} from '@lib/calls/e2e/emojiFingerprint';
import I18n, {i18n} from '@lib/langPack';
import EncryptionBadge from '@components/call/encryptionBadge';

export interface FingerprintBadgeProps {
  emojiHash?: Uint8Array;
  class?: string;
}

export default function FingerprintBadge(props: FingerprintBadgeProps) {
  const emojis = createMemo(() => props.emojiHash ? emojiFingerprint(props.emojiHash) : undefined);
  const caption = () => I18n.format(emojis() ? 'ConferenceEncrypted' : 'ConferenceEncryptedSyncing', true);

  return (
    <EncryptionBadge
      class={props.class}
      emojis={emojis()}
      caption={caption()}
      shortCaption={I18n.format('ConferenceEncryptedShort', true)}
      text={i18n('ConferenceEncryptedInfo')}
    />
  );
}
