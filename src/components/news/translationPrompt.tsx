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

/**
 * The question among the posts once some of them are in other languages: "Translate posts in other languages into
 * English?" — and, translated, which languages the user reads and are not to be translated, the interface's picked
 * already, as the iOS client asks it. The languages are the list chats keep too (Settings → Language → Do Not
 * Translate), so what is read in one is read in the other.
 */

/**
 * The languages not to be translated, as chips: the common ones and the feed's, those `picked`, a press says which
 * (`onToggle`); and "Other", every language in a list to pick from (`onPick`, with what is picked there). Offered as
 * they were when shown (`offered`), so a chip stays where it is as it is pressed; those picked from the list join
 * them.
 */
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
  /** the languages being picked, after "Translate" */
  picking: boolean,
  /** what posts are translated into */
  language: TranslatableLanguageISO,
  /** the languages of the feed's posts that would be translated, by how many posts */
  feedLanguages: () => ReadonlyMap<TranslatableLanguageISO, number>,
  onTranslate: () => void,
  onNotNow: () => void
}) {
  const [appSettings, setAppSettings] = useAppSettings();
  // * the list is the chats' one, kept as it is picked
  const picked = () => getDoNotTranslateLanguages(appSettings.translations.doNotTranslate);

  // * The question and the languages take each other's place, the languages coming in from the question's height. The
  // * question's height is read before the swap, and the languages are animated once they are in the feed: the swap
  // * puts them there after the change that asks for it
  let section: HTMLElement, fromHeight: number;
  // * the languages offered as they are when they are asked for (the feed's counted until then), and then as they were,
  // * with those picked from the list of all of them after them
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
      {/* kept as they are picked: the block stays until News is opened again */}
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
