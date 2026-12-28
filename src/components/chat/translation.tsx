import {Accessor, createEffect, createMemo, createSignal, JSX} from 'solid-js';
import deferredPromise from '@helpers/cancellablePromise';
import ListenerSetter from '@helpers/listenerSetter';
import usePeerTranslation from '@hooks/usePeerTranslation';
import {AppManagers} from '@lib/managers';
import I18n, {i18n} from '@lib/langPack';
import {NULL_PEER_ID} from '@appManagers/constants';
import SearchIndex from '@lib/searchIndex';
import Languages from '@lib/tinyld/languages';
import usePremium from '@stores/premium';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import Icon from '@components/icon';
import showPickUserPopup from '@components/popups/pickUser';
import RowTsx from '@components/rowTsx';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import Chat from '@components/chat/chat';
import ChatTopbar from '@components/chat/topbar';
import {useAppSettings} from '@stores/appSettings';
import {toastNew} from '@components/toast';
import {usePeer} from '@stores/peers';
import {Chat as MTChat} from '@layer';
import TopbarPlate, {createTopbarPlate, TopbarPlateController} from '@components/chat/topbarPlate';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {addDoNotTranslateLanguage} from '@helpers/getDoNotTranslateLanguages';
import {assumePeerLanguage} from '@stores/peerLanguage';

export function pickLanguage<T extends boolean>(
  multi?: T,
  selected?: Array<TranslatableLanguageISO>,
  /** under the list, given the way to close the picker without a language */
  footer?: (close: () => void) => JSX.Element
): T extends true ? Promise<TranslatableLanguageISO[]> : Promise<TranslatableLanguageISO> {
  const deferred = deferredPromise<TranslatableLanguageISO>();

  const index = new SearchIndex({ignoreCase: true});
  const map: Map<string, [string, string]> = new Map();
  Languages.forEach(([iso2, name]) => {
    const translated = I18n.format(`Language.${iso2}`, true);
    map.set(iso2, [name, translated]);
    index.indexObjectArray(iso2, [iso2, name, translated]);
  });

  const popup = showPickUserPopup({
    peerType: ['custom'],
    renderResultsFunc: (iso2s) => {
      const selector = popup.selector;
      if(!selector) return;
      const middleware = selector.getRowsMiddleware();
      iso2s.forEach((iso2) => {
        const entry = map.get(iso2 as any as string);
        if(!entry) return;
        const [name, translated] = entry;
        const checkbox = multi ? selector.checkbox(selector.selected.has(iso2)) : undefined;
        const row = wrapSolidComponent(() => (
          <RowTsx
            ref={(element) => {
              element.dataset.peerId = String(iso2);
            }}
            clickable
            havePadding={multi}
          >
            {checkbox}
            <RowTsx.Title>{translated}</RowTsx.Title>
            <RowTsx.Subtitle>{name}</RowTsx.Subtitle>
          </RowTsx>
        ), middleware);

        selector.list.append(row);
      });
    },
    placeholder: 'Search',
    getMoreCustom: async(q) => {
      const filtered = q ? [...index.search(q)] : Languages.map(([iso2]) => iso2);
      return {
        result: filtered as any,
        isEnd: true
      };
    },
    onSelect: (results) => {
      const keys = results.map(({key}) => key);
      deferred.resolve(multi ? keys as any : keys[0]);
    },
    multiSelect: multi,
    titleLangKey: 'Telegram.LanguageViewController',
    checkboxSide: 'left',
    noPlaceholder: true,
    onClose: () => deferred.reject(),
    footerButtonProps: {
      children: i18n('Save')
    },
    footer: footer && (() => footer(() => popup.hide()))
  });

  // Only in multi-select: `addInitial` in single-select mode counts as a user
  // pick and instantly resolves + closes the popup, and the `add` override is
  // dead anyway (chips are rendered by the selector only when multi is on).
  if(multi && selected && popup.selector) {
    const selector = popup.selector;
    const _add = selector.add.bind(selector);
    selector.add = ({key, scroll}) => {
      const ret = _add({
        key: key,
        title: i18n(`Language.${key as TranslatableLanguageISO}`),
        scroll,
        fallbackIcon: 'check'
      });
      return ret;
    };

    selector.addInitial(selected);
  }

  return deferred as any;
}

export type ChatTranslationPlate = TopbarPlateController & {
  setPeerId: (peerId: PeerId) => void
};

function TranslationPlateBody(props: {
  peerId: Accessor<PeerId>,
  managers: AppManagers,
  setHidden: (hidden: boolean) => void
}) {
  const i = new I18n.IntlElement({key: 'DoNotTranslateLanguage'});

  const peerTranslation = createMemo(() => usePeerTranslation(props.peerId()));
  const isPremium = usePremium();

  createEffect(() => {
    const language = peerTranslation().peerLanguage();
    if(!language) return;
    i.compareAndUpdate({args: [i18n(`Language.${language}`)]});
  });

  createEffect(() => props.setHidden(!peerTranslation().shouldShow()));

  const listenerSetter = new ListenerSetter();
  const menu = ButtonMenuToggle({
    direction: 'bottom-left',
    buttonOptions: {ariaLabel: 'MultiAccount.More'},
    buttons: [{
      icon: 'premium_translate',
      text: 'Chat.Translate.Menu.To',
      onClick: async() => {
        const iso2 = await pickLanguage(false);
        peerTranslation().setLanguage(iso2);
      },
      verify: isPremium
    }, {
      icon: 'hand',
      textElement: i.element,
      onClick: () => {
        const [_, setAppSettings] = useAppSettings();
        const language = peerTranslation().peerLanguage();
        if(!language) return;
        assumePeerLanguage(props.peerId(), undefined);
        setAppSettings('translations', 'doNotTranslate', (arr) => addDoNotTranslateLanguage(arr, language));
      },
      verify: isPremium,
      separatorDown: true
    }, {
      icon: 'crossround',
      text: 'Hide',
      onClick: () => {
        const peer = usePeer(props.peerId());
        toastNew({
          langPackKey: (peer as MTChat.channel).pFlags.broadcast ?
            'TranslationBarHiddenChannel' :
            'TranslationBarHidden'
        });
        props.managers.appTranslationsManager.togglePeerTranslations(props.peerId(), true);
      }
    }],
    listenerSetter
  });
  menu.classList.add('pinned-translation-menu');

  return (
    <>
      <TopbarPlate.PrimaryButton
        onClick={() => {
          const translation = peerTranslation();
          if(!translation.canTranslate()) {
            hotReloadGuard.showPremiumPopup({feature: 'translations'});
            return;
          }
          translation.toggle(!translation.enabled());
        }}
      >
        {Icon('premium_translate', 'pinned-translation-primary-button-icon')}
        {peerTranslation().enabled() ?
          i18n('ShowOriginalButton') :
          i18n('TranslateToButton', [i18n(`Language.${peerTranslation().language()}`)])
        }
      </TopbarPlate.PrimaryButton>
      {menu}
    </>
  );
}

export default function createChatTranslationPlate(
  topbar: ChatTopbar,
  chat: Chat,
  managers: AppManagers
): ChatTranslationPlate {
  const [peerId, setPeerIdSignal] = createSignal<PeerId>(NULL_PEER_ID);

  const plate = createTopbarPlate({
    modifier: 'translation',
    height: 48,
    onVisibilityChange: () => topbar.setFloating(),
    render: ({setHidden}) => <TranslationPlateBody peerId={peerId} managers={managers} setHidden={setHidden} />
  });

  return {
    ...plate,
    setPeerId: (next) => setPeerIdSignal(next)
  };
}
