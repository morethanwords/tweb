import {Accessor, createRoot, createSignal, Index, onCleanup, Show} from 'solid-js';
import type {FeedInterestCategory} from '@layer';
import type {AppManagers} from '@lib/managers';
import type {NewsInterests as NewsInterestsState} from '@appManagers/appNewsManager';
import rootScope from '@lib/rootScope';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import {i18n} from '@lib/langPack';
import {hotListen} from '@helpers/hotModule';
import debounce from '@helpers/schedulers/debounce';
import toggleInSet from '@helpers/toggleInSet';
import noop from '@helpers/noop';
import {toastNew} from '@components/toast';
import NewsChip from '@components/news/chip';
import NewsPrompt from '@components/news/prompt';

/**
 * "What are you interested in?" — the topics For you leans to, as the server keeps them (`feed.getInterestCategories`):
 * asked where the server puts the question among For you's posts, and picked again in the News settings. Picks are
 * sent a second after the last one, as the iOS client sends them; one not taken goes back to what the server has.
 */

/** How long picks wait for more before they are sent. */
const SAVE_DELAY = 1000;

/**
 * One for the tab, which the question among the posts and the settings both show: a pick in one is a pick in the
 * other. Another account's are not this one's
 */
const [shared, setShared] = createRoot(() => createSignal<{interests?: NewsInterestsState, chosen?: ReadonlySet<number>}>({}));

/**
 * Picks on their way, with the managers of the account they were made in, bound to it for good: a switch to another
 * one does not take them, and they still go to theirs.
 */
let pending: {managers: AppManagers, ids: number[], onSaved?: () => void};
// * One save at a time, for every account, so the server's answers come in the order they were asked: picks made
// * meanwhile wait for it. A switch to another account makes what is on its way stale for the tab
let saving: Promise<void>, epoch = 0;

const save = () => {
  const picks = pending;
  if(!picks || saving) {
    return;
  }

  pending = undefined;
  const at = epoch;
  const done = (saved: boolean) => {
    if(at !== epoch) return;
    saving = undefined;
    if(saved) {
      setShared((state) => ({
        interests: state.interests && {...state.interests, selected: picks.ids},
        chosen: pending ? state.chosen : undefined
      }));
      picks.onSaved?.();
    } else if(!pending) {
      // * back to what the server kept: the last picks it took
      setShared((state) => ({...state, chosen: undefined as ReadonlySet<number>}));
      toastNew({langPackKey: 'News.Interests.Error'});
    }

    // * picks made meanwhile go now, unless more are still being made
    if(!scheduleSave.isDebounced()) save();
  };

  saving = picks.managers.appNewsManager.setInterests(picks.ids).then((saved) => done(!!saved), () => done(false));
};
const scheduleSave = debounce(save, SAVE_DELAY, false, true);
const saveNow = () => {
  scheduleSave.clearTimeout();
  save();
};

hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  scheduleSave.clearTimeout();
  const left = pending;
  pending = undefined;
  ++epoch;
  setShared({});
  if(!left && !saving) {
    return;
  }

  // * picks of the account switched from that waited for a save on its way still go to it, after that save; and the
  // * next picks, of whichever account, after them
  const queue = (saving ?? Promise.resolve()).then(() => left?.managers.appNewsManager.setInterests(left.ids)).then(noop, noop);
  saving = queue;
  queue.then(() => {
    if(saving !== queue) return;
    saving = undefined;
    if(!scheduleSave.isDebounced()) save();
  });
});

/**
 * The topics as chips, picked or not: those picked are `chosen`, a press says which (`onToggle`). By their places: the
 * topics asked for again, as they are each time the settings open, change the chips shown rather than make them anew
 * (the focus on one stays, its emoji is not drawn again)
 */
export function NewsInterestChips(props: {
  categories: FeedInterestCategory.feedInterestCategory[],
  chosen: ReadonlySet<number>,
  onToggle: (id: number) => void
}) {
  return (
    <Index each={props.categories}>{(category) => (
      <NewsChip
        emoji={category().emoji}
        emojiDocumentId={category().emoji_document_id}
        chosen={props.chosen.has(category().id)}
        onToggle={() => props.onToggle(category().id)}
      >
        {/* * the server's words, in whichever direction they are written */}
        <span dir="auto">{category().title}</span>
      </NewsChip>
    )}</Index>
  );
}

/** The topics and those picked, as the server has them, and a pick that goes to it (`onSaved` once it took it). */
export function createNewsInterests(managers: Accessor<AppManagers>, onSaved?: () => void) {
  const loaded = managers().appNewsManager.getInterests().then((interests) => {
    interests && setShared((state) => ({...state, interests}));
  }, noop);
  // * settled once they are in, or not to be had — at once where the tab has them already (asked again all the same):
  // * what waits to be drawn whole waits for it
  const ready = shared().interests ? Promise.resolve() : loaded;

  const categories = () => shared().interests?.categories ?? [];
  const selected = () => shared().chosen ?? new Set(shared().interests?.selected ?? []);

  // * gone before a second has passed: what was picked is sent then
  onCleanup(() => pending && saveNow());

  return {
    ready,
    categories,
    selected,
    toggle: (id: number) => {
      const chosen = toggleInSet(selected(), id);
      setShared((state) => ({...state, chosen}));
      // * in the order the topics are given
      const ids = categories().map((category) => category.id).filter((id) => chosen.has(id));
      const accountManagers = managers();
      pending = {managers: bindManagersToAccount(accountManagers, getManagersSession(accountManagers).accountNumber), ids, onSaved};
      scheduleSave();
    }
  };
}

/** The question among For you's posts; none while the server has no topics to ask about. */
export default function NewsInterests(props: {
  managers: Accessor<AppManagers>,
  onSaved: () => void,
  /** the feed's first page waits for the topics, to show them with its posts */
  loadPromises?: Promise<any>[]
}) {
  const interests = createNewsInterests(props.managers, props.onSaved);
  props.loadPromises?.push(interests.ready);
  return (
    <Show when={interests.categories().length}>
      <NewsPrompt title={i18n('News.Interests.Title')}>
        <NewsInterestChips
          categories={interests.categories()}
          chosen={interests.selected()}
          onToggle={interests.toggle}
        />
      </NewsPrompt>
    </Show>
  );
}
