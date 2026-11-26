import {createMemo} from 'solid-js';
import {emojiFingerprint} from '@lib/calls/e2e/emojiFingerprint';
import I18n, {i18n} from '@lib/langPack';
import EncryptionBadge from '@components/call/encryptionBadge';

/*
 * A video chat's encryption key (call/encryptionBadge.tsx): the four emoji of the key the
 * participants agree on, with the words of a conference — the key is the same for everyone and
 * changes when someone joins or leaves. In a wide panel its styles (_conferenceCall.scss) carry the
 * pill over the participants' column, or into the header beside its buttons while the column is
 * hidden.
 */

export interface FingerprintBadgeProps {
  /** The call's `emoji_hash`; none while the participants still agree on the key. */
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
