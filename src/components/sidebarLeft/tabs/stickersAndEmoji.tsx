import {Component, createResource, onMount, Show} from 'solid-js';
import assumeType from '@helpers/assumeType';
import createContextMenu from '@helpers/dom/createContextMenu';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import Sortable from '@helpers/dom/sortable';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {StickerSet, MessagesAllStickers} from '@layer';
import {i18n, LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope from '@lib/rootScope';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import LazyLoadQueue from '@components/lazyLoadQueue';
import showStickersPopup from '@components/popups/stickers';
import Row from '@components/rowTsx';
import Section, {appendSectionContent} from '@components/section';
import wrapStickerSetThumb from '@components/wrappers/stickerSetThumb';
import ReactionStickerPreview from '@components/reactionStickerPreview';
import {useAppSettings} from '@stores/appSettings';
import {getStickerSetInputById} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import getStickerSetType from '@lib/appManagers/utils/stickers/getStickerSetType';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {IconTsx} from '@components/iconTsx';
import {mountSolidComponent, unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';

const StickersAndEmoji: Component = () => {
  const [tab] = useSuperTab();
  const [appSettings, setAppSettings] = useAppSettings();
  const promiseCollector = usePromiseCollector();
  const [quickReactionDoc, {refetch: refetchQuickReaction}] = createResource(async() => {
    const reaction = await tab.managers.appReactionsManager.getQuickReaction();
    return reaction._ === 'availableReaction' ?
      reaction.static_icon :
      tab.managers.appEmojiManager.getCustomEmojiDocument(reaction.document_id);
  });

  // * the row to the archive stands only while there is something in it, as in Android; a failed
  // * answer leaves it out rather than failing the tab
  const [archivedCount, {refetch: refetchArchivedCount}] = createResource(() => {
    return tab.managers.appStickersManager.getArchivedStickers(0, 0).then(({count}) => count, () => 0);
  });

  onMount(() => {
    tab.container.classList.add('stickers-emoji-container');

    const allStickersPromise = tab.managers.appStickersManager.getAllStickers();

    const promises: Promise<any>[] = [];

    {
      let suggestStickersRow: HTMLElement;

      const map: {[k in typeof appSettings.stickers.suggest]: LangPackKey} = {
        all: 'SuggestStickersAll',
        installed: 'SuggestStickersInstalled',
        none: 'SuggestStickersNone'
      };

      const setStickersSuggest = (value: typeof appSettings.stickers.suggest) => {
        if(appSettings.stickers.suggest === value) return;
        setAppSettings('stickers', 'suggest', value);
      };

      const section = unwrapSolidElement(
        <Section caption="LoopAnimatedStickersInfo">
          <Show when={archivedCount()}>
            <Row clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppArchivedStickersTab).open()}>
              <Row.Icon icon="archive" />
              <Row.Title
                titleRight={numberThousandSplitter(archivedCount())}
                titleRightSecondary
              >
                {i18n('ArchivedStickers')}
              </Row.Title>
            </Row>
          </Show>
          <Row
            havePadding
            clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppQuickReactionTab).open()}
          >
            <Row.Title>{i18n('DoubleTapSetting')}</Row.Title>
            <ReactionStickerPreview sticker={quickReactionDoc()} />
          </Row>
          <Row ref={suggestStickersRow} clickable>
            <Row.Icon icon="lamp_filled" />
            <Row.Title
              titleRight={i18n(map[appSettings.stickers.suggest])}
              titleRightSecondary
            >
              {i18n('Stickers.SuggestStickers')}
            </Row.Title>
          </Row>
          <Row>
            <Row.Icon icon="flip" />
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                stateKey={joinDeepPath('settings', 'stickers', 'loop')}
                toggle
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('InstalledStickers.LoopAnimated')}</Row.Title>
          </Row>
        </Section>
      ) as HTMLElement;

      createContextMenu({
        buttons: [{
          icon: 'stickers_face',
          text: 'SuggestStickersAll',
          onClick: setStickersSuggest.bind(null, 'all')
        }, {
          icon: 'newprivate',
          text: 'SuggestStickersInstalled',
          onClick: setStickersSuggest.bind(null, 'installed')
        }, {
          icon: 'stop',
          text: 'SuggestStickersNone',
          onClick: setStickersSuggest.bind(null, 'none')
        }],
        listenTo: suggestStickersRow,
        middleware: tab.middlewareHelper.get(),
        listenForClick: true
      });

      tab.listenerSetter.add(rootScope)('quick_reaction', () => {
        refetchQuickReaction();
      });

      tab.scrollable.append(section);
    }

    tab.scrollable.append(unwrapSolidElement(
      <Section name="Emoji">
        <Row>
          <Row.Icon icon="lamp_filled" />
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              stateKey={joinDeepPath('settings', 'emoji', 'suggest')}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('GeneralSettings.EmojiPrediction')}</Row.Title>
        </Row>
        <Row>
          <Row.Icon icon="emoji_filled" />
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              stateKey={joinDeepPath('settings', 'emoji', 'big')}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('GeneralSettings.BigEmoji')}</Row.Title>
        </Row>
      </Section>
    ) as HTMLElement);

    tab.scrollable.append(unwrapSolidElement(
      <Section name="DynamicPackOrder" caption="DynamicPackOrderInfo">
        <Row>
          <Row.Icon icon="replace_squares" />
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              stateKey={joinDeepPath('settings', 'stickers', 'dynamicPackOrder')}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('DynamicPackOrder')}</Row.Title>
        </Row>
      </Section>
    ) as HTMLElement);

    {
      const section = unwrapSolidElement(
        <Section
          name="Telegram.InstalledStickerPacksController"
          caption="StickersBotInfo"
        />
      ) as HTMLElement;

      const stickerSets: {[id: string]: {container: HTMLElement, dispose: VoidFunction}} = {};

      // the sortable list gets a content element of its own: reordering reads the
      // element's children, so the section's title must not be among them
      const stickersContent = appendSectionContent(section);

      const lazyLoadQueue = new LazyLoadQueue();
      const renderStickerSet = (stickerSet: StickerSet.stickerSet, method: 'append' | 'prepend' = 'append') => {
        const media = document.createElement('div');
        const mounted = mountSolidComponent((middleware) => {
          wrapStickerSetThumb({
            set: stickerSet,
            container: media,
            group: 'GENERAL-SETTINGS',
            lazyLoadQueue,
            width: 36,
            height: 36,
            autoplay: true,
            middleware
          });

          return (
            <Row
              class="row-sortable"
              havePadding
              clickable={() => showStickersPopup(getStickerSetInputById(stickerSet))}
            >
              <Row.Title>{wrapEmojiText(stickerSet.title)}</Row.Title>
              <Row.Subtitle>{i18n('Stickers', [stickerSet.count])}</Row.Subtitle>
              <Row.Media element={media} />
              <IconTsx icon="menu" class="row-sortable-icon" />
            </Row>
          );
        }, tab.middlewareHelper.get());
        const row = mounted.element;

        row.dataset.id = '' + stickerSet.id;
        stickerSets[stickerSet.id] = {container: row, dispose: mounted.dispose};

        stickersContent[method](row);
      };

      const promise = allStickersPromise.then((allStickers) => {
        assumeType<MessagesAllStickers.messagesAllStickers>(allStickers);
        const promises = allStickers.sets.map((stickerSet) => renderStickerSet(stickerSet));
        return Promise.all(promises);
      });

      promises.push(promise);

      tab.listenerSetter.add(rootScope)('stickers_installed', (set) => {
        // * the list is of sticker sets: a pack of custom emoji or of masks has no place in it, nor in its archive
        if(getStickerSetType(set) !== 'stickers') {
          return;
        }

        if(!stickerSets[set.id]) {
          renderStickerSet(set, 'prepend');
        }

        // * it may have come out of the archive
        if(archivedCount()) {
          refetchArchivedCount();
        }
      });

      tab.listenerSetter.add(rootScope)('stickers_deleted', (set) => {
        // * archived by hand, or by the server to make room for a set just added
        if(set.pFlags.archived) {
          refetchArchivedCount();
        }

        const row = stickerSets[set.id];
        if(row) {
          row.dispose();
          row.container.remove();
          delete stickerSets[set.id];
        }
      });

      tab.listenerSetter.add(rootScope)('stickers_order', ({type, order}) => {
        if(type !== 'stickers') {
          return;
        }

        order.forEach((id, idx) => {
          const row = stickerSets[id];
          if(!row) {
            return;
          }

          positionElementByIndex(row.container, stickersContent, idx);
        });
      });

      tab.listenerSetter.add(rootScope)('stickers_top', (id) => {
        const row = stickerSets[id];
        if(!row) {
          return;
        }

        positionElementByIndex(row.container, stickersContent, 0);
      });

      new Sortable({
        list: stickersContent,
        middleware: tab.middlewareHelper.get(),
        onSort: (idx, newIdx) => {
          const order = Array.from(stickersContent.children).map((el) => (el as HTMLElement).dataset.id);
          tab.managers.appStickersManager.reorderStickerSets(order);
        }
      });

      tab.scrollable.append(section);
    }

    promiseCollector.collect(Promise.all(promises));
  });

  return null;
};

export default StickersAndEmoji;
