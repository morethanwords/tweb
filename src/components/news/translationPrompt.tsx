import {createEffect, For, on, Show, createSignal, untrack} from 'solid-js';
import {i18n} from '@lib/langPack';
import getDoNotTranslateLanguages from '@helpers/getDoNotTranslateLanguages';
import {useAppSettings} from '@stores/appSettings';
import noop from '@helpers/noop';
import NewsChip, {NewsChipButton} from '@components/news/chip';
import NewsPrompt, {NewsPromptButton} from '@components/news/prompt';
import {swapIn} from '@components/news/motion';
import {getOfferedLanguages, toggleLanguage, withPickedLanguages} from '@components/news/translation';
import pickNewsLanguage from '@components/news/pickLanguage';

export function NewsLanguageChips(props: {
  offered: readonly TranslatableLanguageISO[],
  picked: readonly TranslatableLanguageISO[],
  onToggle: (lang: TranslatableLanguageISO) => void,
  onPick: (picked: TranslatableLanguageISO[]) => void
}) {
  const pickOther = () => pickNewsLanguage(true, [...props.picked]).then(props.onPick, noop);

  return (
    <>
      <For each={props.offered}>{(lang) => (
        <NewsChip chosen={props.picked.includes(lang)} onToggle={() => props.onToggle(lang)}>
          {i18n(`Language.${lang}`)}
        </NewsChip>
      )}</For>
      <NewsChipButton icon="next" onClick={pickOther}>{i18n('Other')}</NewsChipButton>
    </>
  );
}

export default function NewsTranslationPrompt(props: {
  picking: boolean,
  language: TranslatableLanguageISO,
  feedLanguages: () => ReadonlyMap<TranslatableLanguageISO, number>,
  onTranslate: () => void,
  onNotNow: () => void
}) {
  const [appSettings, setAppSettings] = useAppSettings();
  const picked = () => getDoNotTranslateLanguages(appSettings.translations.doNotTranslate);

  let section: HTMLElement, fromHeight: number;
  // Freeze the offer while the user picks languages so new detections don't reorder the chips.
  const offer = () => getOfferedLanguages(untrack(picked), untrack(props.feedLanguages));
  const [offered, setOffered] = createSignal(offer());
  const [picking, setPicking] = createSignal(untrack(() => props.picking));
  createEffect(on(() => props.picking, (value) => {
    fromHeight = section?.offsetHeight;
    if(value) setOffered(offer());
    setPicking(value);
  }, {defer: true}));
  const ref = (element: HTMLElement) => {
    section = element;
    const from = fromHeight;
    fromHeight = undefined;
    if(from !== undefined) {
      queueMicrotask(() => element.isConnected && swapIn(element, from, true));
    }
  };

  return (
    <Show
      when={picking()}
      fallback={
        <NewsPrompt
          ref={ref}
          title={i18n('News.Translation.Ask', [i18n(`Language.${props.language}`)])}
          actions={
            <>
              <NewsPromptButton primary onClick={props.onTranslate}>{i18n('Translate')}</NewsPromptButton>
              <NewsPromptButton onClick={props.onNotNow}>{i18n('News.NotNow')}</NewsPromptButton>
            </>
          }
        />
      }
    >
      <NewsPrompt ref={ref} title={i18n('News.Translation.DoNotTranslate')}>
        <NewsLanguageChips
          offered={offered()}
          picked={picked()}
          onToggle={(lang) => setAppSettings('translations', 'doNotTranslate', toggleLanguage(picked(), lang))}
          onPick={(languages) => {
            setAppSettings('translations', 'doNotTranslate', languages);
            setOffered(withPickedLanguages(offered(), languages));
          }}
        />
      </NewsPrompt>
    </Show>
  );
}
