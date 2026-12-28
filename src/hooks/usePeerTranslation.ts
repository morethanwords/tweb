import {useFullPeer} from '@stores/fullPeers';
import {batch, createEffect, createMemo} from 'solid-js';
import usePeerLanguage, {assumePeerLanguage} from '@stores/peerLanguage';
import useDynamicCachedValue from '@helpers/solid/useDynamicCachedValue';
import I18n from '@lib/langPack';
import usePremium from '@stores/premium';
import {useAppSettings} from '@stores/appSettings';
import {usePeer} from '@stores/peers';
import {Chat} from '@layer';
import {useAppState} from '@stores/appState';
import _areTranslationsAvailable from '@helpers/areTranslationsAvailable';
import isPeerTranslationHidden from '@appManagers/utils/peers/isPeerTranslationHidden';

function _usePeerTranslation(peerId: PeerId) {
  const [appSettings, setAppSettings] = useAppSettings();
  const [appState] = useAppState();

  const fullPeer = useFullPeer(peerId);
  const peer = usePeer(() => peerId);
  const peerLanguage = usePeerLanguage(() => peerId, true);
  const isPremium = usePremium();

  const areTranslationsAvailable = (manual?: boolean) => _areTranslationsAvailable(appState.appConfig, manual);

  const canTranslate = (manual?: boolean) => {
    if(!areTranslationsAvailable(manual)) {
      return false;
    }

    if(manual) {
      return true;
    }

    return isPremium() || (!!peer() && !!(peer() as Chat.channel).pFlags.autotranslation);
  };

  const shouldShow = createMemo<boolean | undefined>(() => {
    if(!canTranslate()) {
      return;
    }

    const _peerLanguage = peerLanguage();
    if(!_peerLanguage || !appSettings.translations.enabled) {
      return;
    }

    if(
      !fullPeer() ||
      isPeerTranslationHidden(fullPeer()) ||
      appSettings.translations.doNotTranslate.includes(_peerLanguage)
    ) {
      return false;
    }

    return true;
  });

  const ret = {
    peerLanguage,
    language: (): TranslatableLanguageISO => (appSettings.translations.peers[peerId] || I18n.langCodeNormalized()) as any,
    setLanguage: (lang: string) => setAppSettings('translations', 'peers', peerId, lang),
    enabled: createMemo(() => !!(canTranslate() && appSettings.translations.enabled && appSettings.translations.enabledPeers[peerId]) && shouldShow()),
    // `false` is kept: `continueTranslation` must tell a peer turned off from one never asked about
    toggle: (enabled: boolean) => setAppSettings('translations', 'enabledPeers', peerId, enabled),
    /**
     * The peer is opened from its message shown translated elsewhere: it goes on translated, unless the user has turned
     * its translation off. A language it is already translated into stays, as on Android (`openedNewsTranslation`)
     */
    continueTranslation: (from: TranslatableLanguageISO, to: TranslatableLanguageISO) => {
      const {enabled, enabledPeers} = appSettings.translations;
      if(!canTranslate() || !enabled || isPeerTranslationHidden(fullPeer()) || enabledPeers[peerId] === false) {
        return;
      }

      batch(() => {
        assumePeerLanguage(peerId, from);
        if(enabledPeers[peerId]) return;
        if(ret.language() !== to) ret.setLanguage(to);
        ret.toggle(true);
      });
    },
    shouldShow,
    canTranslate,
    areTranslationsAvailable
  } as const;

  createEffect(() => {
    if(ret.shouldShow() === false && ret.enabled()) {
      ret.toggle(false);
    }
  });

  return ret;
}

export default function usePeerTranslation(peerId: PeerId) {
  return useDynamicCachedValue(() => 'usePeerTranslation-' + peerId, () => _usePeerTranslation(peerId))();
}
