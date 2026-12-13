import {Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {i18n} from '@lib/langPack';
import A11yButton from '@components/a11yButton';
import {AvatarNewTsx} from '@components/avatarNew';
import PeerTitle from '@components/peerTitle';
import {IconTsx} from '@components/iconTsx';
import type {NewsPost} from '@components/news/feed';
import styles from '@components/news/news.module.scss';

/** A post said not to be of interest, and what more was said of it: no posts of its channel, or fewer like it. */
/** `vote`: the Not Interested it stands on, which a reason said after keeps (`reason`) */
// * `channel`: the channel hidden, as it was when it was hidden — the card's message may be another's of its group since;
// * `target`: the post Not Interested was said of, which its Undo takes back (the card's first may be another post since)
export type NewsDismissal = {
  reason?: 'channel' | 'similar',
  vote?: Promise<unknown>,
  channel?: PeerId,
  target?: {peerId: PeerId, mid: number},
  /** what more was said has been confirmed, and gone: the post is not shown at all */
  gone?: boolean
};

/**
 * What is left in the feed of a post said not to be of interest, in its place, as the iOS client has it: "Post hidden.
 * Tell us more?" and Undo, and what more can be said — none of its channel's posts, none like it — or, once that is
 * said, what it does, with a check and no Undo, before it goes. `data-news-dismissed` is its post's key: the feed finds
 * it by that.
 */
export default function NewsDismissedPost(props: {
  post: NewsPost,
  dismissal: NewsDismissal,
  compact: boolean,
  onUndo: () => void,
  onHideChannel: () => void,
  onHideSimilar: () => void
}) {
  const peerId = () => props.dismissal.channel ?? props.post.message.peerId;
  // * its channel's name, as a phrase puts it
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
            {/* as wide as the marks' column */}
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
