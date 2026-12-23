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

const SAVE_DELAY = 1000;

const [shared, setShared] = createRoot(() => createSignal<{interests?: NewsInterestsState, chosen?: ReadonlySet<number>}>({}));

let pending: {managers: AppManagers, ids: number[], onSaved?: () => void};
// Serialize saves across account switches so an older request cannot overwrite later picks on the server.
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
      setShared((state) => ({...state, chosen: undefined as ReadonlySet<number>}));
      toastNew({langPackKey: 'News.Interests.Error'});
    }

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

  const queue = (saving ?? Promise.resolve()).then(() => left?.managers.appNewsManager.setInterests(left.ids)).then(noop, noop);
  saving = queue;
  queue.then(() => {
    if(saving !== queue) return;
    saving = undefined;
    if(!scheduleSave.isDebounced()) save();
  });
});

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
        <span dir="auto">{category().title}</span>
      </NewsChip>
    )}</Index>
  );
}

export function createNewsInterests(managers: Accessor<AppManagers>, onSaved?: () => void) {
  const loaded = managers().appNewsManager.getInterests().then((interests) => {
    interests && setShared((state) => ({...state, interests}));
  }, noop);
  const ready = shared().interests ? Promise.resolve() : loaded;

  const categories = () => shared().interests?.categories ?? [];
  const selected = () => shared().chosen ?? new Set(shared().interests?.selected ?? []);

  onCleanup(() => pending && saveNow());

  return {
    ready,
    categories,
    selected,
    toggle: (id: number) => {
      const chosen = toggleInSet(selected(), id);
      setShared((state) => ({...state, chosen}));
      const ids = categories().map((category) => category.id).filter((id) => chosen.has(id));
      const accountManagers = managers();
      pending = {managers: bindManagersToAccount(accountManagers, getManagersSession(accountManagers).accountNumber), ids, onSaved};
      scheduleSave();
    }
  };
}

export default function NewsInterests(props: {
  managers: Accessor<AppManagers>,
  onSaved: () => void,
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
