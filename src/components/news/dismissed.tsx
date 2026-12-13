import {Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {i18n} from '@lib/langPack';
import A11yButton from '@components/a11yButton';
import {AvatarNewTsx} from '@components/avatarNew';
import PeerTitle from '@components/peerTitle';
import {IconTsx} from '@components/iconTsx';
import type {NewsPost} from '@components/news/feed';
import styles from '@components/news/news.module.scss';

// Keep the original channel and vote target for Undo. Regrouping can change both the displayed message and the
// card's first part.
export type NewsDismissal = {
  reason?: 'channel' | 'similar',
  vote?: Promise<unknown>,
  channel?: PeerId,
  target?: {peerId: PeerId, mid: number},
  gone?: boolean
};

export default function NewsDismissedPost(props: {
  post: NewsPost,
  dismissal: NewsDismissal,
  compact: boolean,
  onUndo: () => void,
  onHideChannel: () => void,
  onHideSimilar: () => void
}) {
  const peerId = () => props.dismissal.channel ?? props.post.message.peerId;
  const channelTitle = () => new PeerTitle({peerId: peerId()}).element;
  const title = () => {
    switch(props.dismissal.reason) {
      case 'channel': return i18n('News.Hidden.ChannelDone', [channelTitle()]);
      case 'similar': return i18n('News.Feedback.Less');
      default: return i18n('News.Hidden.Title');
    }
  };

  return (
    <section
      class={classNames(styles.dismissed, props.compact && styles.dismissedCompact)}
      data-news-dismissed={props.post.key}
    >
      <div class={styles.dismissedHeader}>
        <IconTsx icon={props.dismissal.reason ? 'check' : 'eyecross'} class={styles.dismissedIcon} />
        <span class={styles.dismissedTitle} role="status">{title()}</span>
        <Show when={!props.dismissal.reason}>
          <A11yButton class={styles.dismissedUndo} onClick={props.onUndo}>{i18n('Undo')}</A11yButton>
        </Show>
      </div>
      <Show when={!props.dismissal.reason}>
        <div class={styles.dismissedOptions}>
          <A11yButton class={styles.dismissedOption} onClick={props.onHideChannel}>
            <AvatarNewTsx class={styles.dismissedAvatar} peerId={peerId()} size={props.compact ? 20 : 24} />
            <span class={styles.dismissedOptionText}>{i18n('News.Hidden.NotFromChannel', [channelTitle()])}</span>
          </A11yButton>
          <A11yButton class={styles.dismissedOption} onClick={props.onHideSimilar}>
            <IconTsx icon="dislike" class={styles.dismissedIcon} />
            <span class={styles.dismissedOptionText}>{i18n('News.Hidden.NotLikeThis')}</span>
          </A11yButton>
        </div>
      </Show>
    </section>
  );
}
