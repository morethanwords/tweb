import type {AppStickersManager} from '@appManagers/appStickersManager';
import type ChatInput from '@components/chat/input';
import PopupElement, {createPopup, PopupContext} from '@components/popups/indexTsx';
import wrapSticker from '@components/wrappers/sticker';
import LazyLoadQueue from '@components/lazyLoadQueue';
import {putPreloader} from '@components/putPreloader';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import mediaSizes from '@helpers/mediaSizes';
import {i18n} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {toastNew} from '@components/toast';
import createStickersContextMenu from '@helpers/dom/createStickersContextMenu';
import attachMediaPeekListeners from '@components/mediaPeek';
import {Document, MessageEntity, StickerSet} from '@layer';
import RowTsx from '@components/rowTsx';
import rootScope from '@lib/rootScope';
import wrapCustomEmoji from '@components/wrappers/customEmoji';
import emoticonsDropdown from '@components/emoticonsDropdown';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {copyTextToClipboard} from '@helpers/clipboard';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {MESSAGE_LINK_ENTITY_TYPES} from '@lib/richTextProcessor/filterDisabledEntities';
import DEBUG from '@config/debug';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import appDownloadManager from '@lib/appDownloadManager';
import pause from '@helpers/schedulers/pause';
import toArray from '@helpers/array/toArray';
import ListenerSetter from '@helpers/listenerSetter';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import {createSignal, JSX, onCleanup, onMount, Show, untrack, useContext} from 'solid-js';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import MyShow from '@helpers/solid/myShow';
import Button from '@components/button';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import isStickerSetAdded from '@appManagers/utils/stickers/isStickerSetAdded';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const ANIMATION_GROUP: AnimationItemGroup = 'STICKERS-POPUP';

// * a set's title is its author's plain text: an @mention in it is a link, as tdesktop has it, and nothing else is — an
// * address in it would open as what is left of it at the line's end, which cuts the title. Emoji are drawn as anywhere
const STICKER_SET_TITLE_DISABLED_ENTITIES: ReadonlySet<MessageEntity['_']> = new Set(
  [...MESSAGE_LINK_ENTITY_TYPES, 'messageEntityBotCommand' as const].filter((type) => type !== 'messageEntityMention')
);

function wrapStickerSetTitle(title: string) {
  return wrapRichText(title, {disabledEntities: STICKER_SET_TITLE_DISABLED_ENTITIES});
}

export const STICKERS_POPUP_KIND = Symbol('stickers-popup');

const TEST_LOADING_DELAY = 0;

export default function showStickersPopup(
  stickerSetInput: Parameters<AppStickersManager['getStickerSet']>[0] | Parameters<AppStickersManager['getStickerSet']>[0][],
  isEmojisInitial?: boolean,
  chatInput: ChatInput | null = hotReloadGuard.appImManager.chat?.input,
  onClose?: () => void
) {
  const [show, setShow] = createSignal(true);

  const handle = {
    hide: () => setShow(false)
  };

  let isEmojis = isEmojisInitial;
  let sets: StickerSet.stickerSet[] = [];
  const updateAddedMap: {[setId: Long]: (added: boolean) => void} = {};
  const deferredCloseCallbacks: (() => void)[] = [];
  let containerEl!: HTMLDivElement;

  function Inner() {
    const context = useContext(PopupContext)!;
    const middleware = untrack(() => context.middlewareHelper).get();
    const managers = untrack(() => context.managers);
    const listenerSetter = new ListenerSetter();

    let scrollableEl!: HTMLDivElement;

    const [titleContent, setTitleContent] = createSignal<JSX.Element>(i18n('Loading'));
    const [menuEl, setMenuEl] = createSignal<HTMLElement>();
    const [isLoaded, setIsLoaded] = createSignal(false);
    const [isAdd, setIsAdd] = createSignal(false);
    const [buttonText, setButtonText] = createSignal<JSX.Element>();
    const [containers, setContainers] = createSignal<JSX.Element>();

    let rawSetsRef: NonNullable<Awaited<ReturnType<AppStickersManager['getStickerSet']>>>[] = [];

    emoticonsDropdown.setIgnoreMouseOut('popup', true);

    onCleanup(() => {
      emoticonsDropdown.setIgnoreMouseOut('popup', false);
      animationIntersector.setOnlyOnePlayableGroup();
      listenerSetter.removeAll();
    });

    const updateButton = () => {
      let buttonAppend: HTMLElement;
      let add: boolean;
      if(sets.length === 1) {
        const firstSet = sets[0];
        buttonAppend = i18n(isEmojis ? 'EmojiCount' : 'Stickers', [firstSet.count]);
        add = !isStickerSetAdded(firstSet);
      } else {
        const installed = sets.filter(isStickerSetAdded);
        let count: number;
        if(sets.length === installed.length) {
          add = false;
          count = sets.length;
        } else {
          add = true;
          count = sets.length - installed.length;
        }
        buttonAppend = i18n('EmojiPackCount', [count]);
      }

      setIsAdd(add);
      setButtonText(i18n(add ? 'AddStickersCount' : 'RemoveStickersCount', [buttonAppend]));
    };

    const onStickerSetUpdate = (set: StickerSet.stickerSet) => {
      const idx = sets.findIndex((s) => s.id === set.id);
      if(idx === -1) return;
      sets[idx] = set;
      updateAddedMap[set.id]?.(isStickerSetAdded(set));
      updateButton();
    };

    subscribeOn(rootScope)('stickers_installed', onStickerSetUpdate);
    subscribeOn(rootScope)('stickers_deleted', onStickerSetUpdate);

    const createStickerSetElements = (set?: StickerSet.stickerSet) => {
      const container = document.createElement('div');
      container.classList.add('sticker-set');

      let headerRow: {container: HTMLElement, buttonRight: HTMLElement} | undefined;
      let setUpdateAdded: ((added: boolean) => void) | undefined;
      if(set) {
        const buttonRight = Button('btn-primary btn-color-primary btn-control-small');
        const row = wrapSolidComponent(() => (
          <RowTsx>
            <RowTsx.Title>{wrapStickerSetTitle(set.title)}</RowTsx.Title>
            <RowTsx.Subtitle>
              {i18n(set.pFlags.emojis ? 'EmojiCount' : 'Stickers', [set.count])}
            </RowTsx.Subtitle>
            <RowTsx.RightContent element={buttonRight} />
          </RowTsx>
        ), middleware);
        headerRow = {container: row, buttonRight};

        setUpdateAdded = (added) => {
          buttonRight.replaceChildren(i18n(added ? 'Stickers.SearchAdded' : 'Stickers.SearchAdd'));
          buttonRight.classList.toggle('active', added);
        };

        setUpdateAdded(isStickerSetAdded(set));
        container.append(headerRow.container);
      }

      const itemsContainer = document.createElement('div');
      itemsContainer.classList.add('sticker-set-stickers');
      container.append(itemsContainer);

      return {container, headerRow, updateAdded: setUpdateAdded, itemsContainer};
    };

    const onStickersClick = wrapAsyncClickHandler(async(e: MouseEvent) => {
      // the popup still takes presses while it fades out: the second of a double click would send again
      if(!show() || !chatInput?.chat.peerId) return;

      const target = findUpClassName(e.target, 'sticker-set-sticker') || findUpClassName(e.target, 'custom-emoji');
      if(!target) return;

      const docId = target.dataset.docId;
      if(!docId) return;

      let shouldHide: boolean | undefined;
      if(isEmojis) {
        const emoji = {docId, emoji: target.dataset.stickerEmoji || ''};
        if(!chatInput.emoticonsDropdown.canUseEmoji(emoji, true)) return;
        shouldHide = chatInput.onEmojiSelected(emoji, false);
      } else {
        shouldHide = await chatInput.sendMessageWithDocument({document: docId, target});
      }
      if(shouldHide) handle.hide();
    });

    const loadStickerSet = async() => {
      const inputs = toArray(stickerSetInput);
      const setsPromises = inputs.map((input) => managers.appStickersManager.getStickerSet(input));
      const rawSetsOrNull = await Promise.all(setsPromises);
      if(!middleware()) return;

      const rawSets = rawSetsOrNull.filter((set): set is NonNullable<typeof set> => !!set);
      const firstSet = rawSets[0];
      if(!firstSet) {
        toastNew({langPackKey: isEmojis ? 'AddEmojiNotFound' : 'StickerSet.DontExist'});
        handle.hide();
        return;
      }

      sets = rawSets.map((set) => set.set);
      rawSetsRef = rawSets;

      isEmojis ??= !!firstSet.set.pFlags.emojis;

      attachClickEvent(scrollableEl, onStickersClick, {listenerSetter});

      const currentChatInput = chatInput;
      const {destroy} = createStickersContextMenu({
        listenTo: scrollableEl,
        getChatInput: currentChatInput ? () => currentChatInput : undefined,
        isPack: true,
        isEmojis,
        onSend: () => handle.hide()
      });
      middleware.onClean(destroy);

      animationIntersector.setOnlyOnePlayableGroup(ANIMATION_GROUP);

      const lazyLoadQueue = new LazyLoadQueue();
      const loadPromises: Promise<any>[] = [];

      const containersPromises = rawSets.map(async(set) => {
        const {container, itemsContainer, headerRow, updateAdded: setUpdateAdded} =
          createStickerSetElements(rawSets.length > 1 ? set.set : undefined);

        if(headerRow) {
          attachClickEvent(headerRow.buttonRight, () => {
            managers.appStickersManager.toggleStickerSet(set.set);
          }, {listenerSetter});
        }

        if(setUpdateAdded) {
          updateAddedMap[set.set.id] = setUpdateAdded;
        }

        let divs: (HTMLElement | DocumentFragment)[];
        const docs = set.documents.filter((doc) => doc?._ === 'document') as Document.document[];
        if(isEmojis) {
          const fragment = wrapCustomEmoji({
            docIds: docs.map((doc) => doc.id),
            loadPromises,
            animationGroup: ANIMATION_GROUP,
            customEmojiSize: mediaSizes.active.esgCustomEmoji,
            middleware
          });

          (Array.from(fragment.children) as HTMLElement[]).slice(1).forEach((element) => {
            const span = document.createElement('span');
            span.classList.add('super-emoji', 'super-emoji-custom');
            element.replaceWith(span);
            span.append(element);
          });

          divs = [fragment];
          itemsContainer.classList.replace('sticker-set-stickers', 'super-emojis');
          itemsContainer.classList.add('is-emojis');
        } else {
          divs = await Promise.all(docs.map(async(doc) => {
            const div = document.createElement('div');
            div.classList.add('sticker-set-sticker');
            const size = mediaSizes.active.popupSticker.width;
            await wrapSticker({
              doc,
              div,
              lazyLoadQueue,
              group: ANIMATION_GROUP,
              play: true,
              loop: true,
              width: size,
              height: size,
              withLock: true,
              loadPromises,
              middleware
            });
            return div;
          }));
        }

        itemsContainer.append(...divs.filter(Boolean));
        return container;
      });

      const containers = await Promise.all(containersPromises);
      await Promise.all(loadPromises);
      if(!middleware()) return;

      const title = rawSets.length === 1 ?
        wrapStickerSetTitle(firstSet.set.title) :
        i18n('Emoji');

      updateButton();

      const buttons: ButtonMenuItemOptionsVerifiable[] = [{
        icon: 'copy',
        text: 'CopyLink',
        onClick: () => {
          const prefix = `https://t.me/${isEmojis ? 'addemoji' : 'addstickers'}/`;
          const text = rawSets.map((set) => prefix + set.set.short_name).join('\n');
          copyTextToClipboard(text);
        }
      }];

      // one set only: several at once are the custom emoji of a message, and emoji packs don't go to the archive
      if(rawSets.length === 1 && !isEmojis) {
        buttons.push({
          icon: 'archive',
          text: 'StickerSet.Archive',
          onClick: () => managers.appStickersManager.archiveStickerSet(sets[0]).then(() => {
            toastNew({langPackKey: 'StickerSet.Archived'});
            handle.hide();
          }, () => {
            toastNew({langPackKey: 'Error.AnError'});
          }),
          verify: () => isStickerSetAdded(sets[0])
        });
      }

      if(DEBUG) {
        buttons.push({
          icon: 'download',
          text: 'MediaViewer.Context.Download',
          onClick: async() => {
            for(const set of rawSets) {
              for(const doc of set.documents) {
                appDownloadManager.downloadToDisc({media: doc as Document.document});
                await pause(100);
              }
            }
          }
        });
      }

      const buttonMenu = ButtonMenuToggle({
        listenerSetter,
        buttonOptions: {ariaLabel: 'MultiAccount.More'},
        buttons,
        direction: 'bottom-left'
      });

      const onReady = () => {
        setTitleContent(title);
        setMenuEl(buttonMenu);
        setIsLoaded(true);
        setContainers(containers);
      };

      setTimeout(onReady, TEST_LOADING_DELAY);
    };

    onMount(() => {
      attachMediaPeekListeners({listenTo: scrollableEl, listenerSetter});

      const onContainerClick = (e: MouseEvent) => {
        const callback = hotReloadGuard.onMediaCaptionClick(containerEl, e);
        if(callback) {
          deferredCloseCallbacks.push(callback);
          handle.hide();
          return false;
        }
      };

      containerEl.addEventListener('click', onContainerClick, {capture: true});
      middleware.onDestroy(() => {
        containerEl.removeEventListener('click', onContainerClick, {capture: true});
      });

      loadStickerSet();
    });

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>{titleContent()}</PopupElement.Title>
          {menuEl()}
        </PopupElement.Header>
        <PopupElement.Scrollable
            ref={scrollableEl}
            class={!isLoaded() ? 'is-loading' : undefined}
            withBorders="top"
          >
          <PopupElement.Body>
            <Show when={isLoaded()} fallback={putPreloader(undefined, true)}>
              {containers()}
            </Show>
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer floating={isLoaded()}>
          <PopupElement.FooterButton
            noRipple
            color={isLoaded() ? (isAdd() ? 'primary' : 'danger') : 'secondary'}
            callback={async() => {
              await managers.appStickersManager.setStickerSetsAdded(
                rawSetsRef.map((set) => set.set),
                isAdd()
              );
            }}
            disabled={!isLoaded()}
          >
            <MyShow when={isLoaded()} fallback={i18n('Loading')}>
              {buttonText()}
            </MyShow>
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </>
    );
  }

  createPopup(() => (
    <PopupElement
      class="popup-stickers"
      closable
      show={show()}
      kind={STICKERS_POPUP_KIND}
      animationGroup={ANIMATION_GROUP}
      onClose={onClose}
      containerProps={{ref: (el) => containerEl = el}}
      onCloseAfterTimeout={() => {
        deferredCloseCallbacks.splice(0).forEach((cb) => cb());
      }}
      old
    >
      <Inner />
    </PopupElement>
  ));
}
