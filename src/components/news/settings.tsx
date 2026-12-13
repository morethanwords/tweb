import {createUniqueId, For, JSX, onMount, Show} from 'solid-js';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import type {Chat} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import noop from '@helpers/noop';
import getDoNotTranslateLanguages, {wrapDoNotTranslateLanguages} from '@helpers/getDoNotTranslateLanguages';
import {useAppSettings} from '@stores/appSettings';
import {appState, setAppState} from '@stores/appState';
import {usePeer} from '@stores/peers';
import Section from '@components/section';
import RowTsx from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {AvatarNewTsx} from '@components/avatarNew';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import setNewsHiddenChannels from '@components/news/hiddenChannels';
import Modes from '@config/modes';
import {requestAppWindowFrame} from '@helpers/appWindow';
import ButtonTsx from '@components/buttonTsx';
import {replaceButtonIcon} from '@components/button';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import pickNewsLanguage from '@components/news/pickLanguage';
import {getNewsTranslationLanguage} from '@components/news/translation';
import {createNewsInterests, NewsInterestChips} from '@components/news/interests';
import type {NewsSettingsPayload} from '@components/news/settingsTab';
import styles from '@components/news/news.module.scss';

/**
 * News's settings (`settingsTab.ts`): the topics For you leans to, as the server keeps them; whether posts are
 * translated, into which language, and from which languages not; and the channels said not to be of interest, to be
 * shown again. Each change is kept at once and answers its question.
 */
export default function NewsSettings() {
  const [tab] = useSuperTab();
  const payload = (tab as typeof tab & {payload: NewsSettingsPayload}).payload;
  const [appSettings, setAppSettings] = useAppSettings();
  const {managers} = tab;

  // * the window's own close rather than a way back: there is nothing behind the screen in its window
  onMount(() => {
    replaceButtonIcon(tab.closeBtn, 'close');
    tab.closeBtn.setAttribute('aria-label', I18n.format('Close', true));
  });

  const changed = () => payload.state.changed = true;
  const interests = createNewsInterests(() => managers, changed);
  // * the window shows once the topics are in, not empty and then filled (`settingsTab.ts`)
  usePromiseCollector().collect(interests.ready);
  const doNotTranslate = () => getDoNotTranslateLanguages(appSettings.translations.doNotTranslate);
  const translateTo = () => getNewsTranslationLanguage(appSettings);

  const ToggleRow = (props: {
    checked: boolean,
    onChange: (checked: boolean) => void,
    title: JSX.Element,
    subtitle?: JSX.Element
  }) => (
    <RowTsx>
      <RowTsx.CheckboxFieldToggle>
        <CheckboxFieldTsx
          checked={props.checked}
          toggle
          onChange={(checked) => {
            changed();
            props.onChange(checked);
          }}
        />
      </RowTsx.CheckboxFieldToggle>
      <RowTsx.Title>{props.title}</RowTsx.Title>
      <Show when={props.subtitle !== undefined}>
        <RowTsx.Subtitle>{props.subtitle}</RowTsx.Subtitle>
      </Show>
    </RowTsx>
  );

  return (
    <>
      <Show when={interests.categories().length}>
        <Section name="News.Settings.Interests">
          <div class={styles.settingsChips}>
            <NewsInterestChips
              categories={interests.categories()}
              chosen={interests.selected()}
              onToggle={interests.toggle}
            />
          </div>
        </Section>
      </Show>

      <Section name="Translation">
        <Show when={payload.canTranslateFeed}>
          <ToggleRow
            checked={!!appSettings.news.translate}
            onChange={(checked) => setAppSettings('news', 'translate', checked)}
            title={i18n('News.Settings.Translate')}
          />
        </Show>
        <RowTsx
          clickable={() => pickNewsLanguage(false).then((lang) => {
            changed();
            setAppSettings('news', 'translateTo', lang);
          }, noop)}
        >
          <RowTsx.Title titleRight={i18n(`Language.${translateTo()}`)} titleRightSecondary>
            {i18n('News.Settings.TranslateTo')}
          </RowTsx.Title>
        </RowTsx>
        {/* the chats' list too (Settings → Language → Do Not Translate), shown as it is there */}
        <RowTsx
          clickable={() => pickNewsLanguage(true, doNotTranslate()).then((languages) => {
            changed();
            setAppSettings('translations', 'doNotTranslate', languages);
          }, noop)}
        >
          <RowTsx.Title titleRight={wrapDoNotTranslateLanguages(doNotTranslate())} titleRightSecondary>
            {i18n('DoNotTranslate')}
          </RowTsx.Title>
        </RowTsx>
      </Section>

      <Show when={appState.newsHiddenChannels?.length}>
        <Section name="News.Settings.Hidden" caption="News.Settings.Hidden.Caption">
          <For each={appState.newsHiddenChannels}>{(peerId) => {
            const subscribers = () => (usePeer(peerId) as Chat.channel)?.participants_count;
            const titleId = createUniqueId(), unhideId = createUniqueId();
            return (
              <RowTsx>
                <RowTsx.Media size="abitbigger">
                  <AvatarNewTsx peerId={peerId} size={42} />
                </RowTsx.Media>
                <RowTsx.Title>
                  <span id={titleId}><PeerTitleTsx peerId={peerId} /></span>
                </RowTsx.Title>
                <RowTsx.Subtitle>
                  {/* * as every channel's row says it (`getChatMembersString`): the whole number */}
                  {subscribers() ? i18n('Peer.Status.Subscribers', [numberThousandSplitter(subscribers())]) : ''}
                </RowTsx.Subtitle>
                <RowTsx.RightContent>
                  {/* named with the channel's title: one of many in the list */}
                  {/* the app's button in a row, as Chat Folders' Add */}
                  <ButtonTsx
                    ref={(element) => element.dataset.newsUnhide = ''}
                    class="btn-control-small"
                    primaryFilled
                    aria-labelledby={`${unhideId} ${titleId}`}
                    onClick={(e: MouseEvent) => {
                      changed();
                      // * with the keyboard layer: the focus goes on to the next channel's Unhide, or the one before; the
                      // * last one gone, to the window's close
                      const unhides = Modes.a11y ? Array.from(tab.container.querySelectorAll<HTMLElement>('[data-news-unhide]')) : [];
                      const index = unhides.indexOf(e.currentTarget as HTMLElement);
                      const next = unhides[index + 1] ?? unhides[index - 1];
                      setNewsHiddenChannels(managers, appState.newsHiddenChannels.filter((id) => id !== peerId));
                      if(Modes.a11y) requestAppWindowFrame(() => ((next?.isConnected && next) || tab.closeBtn)?.focus());
                    }}
                  >
                    <span id={unhideId}>{i18n('News.Settings.Unhide')}</span>
                  </ButtonTsx>
                </RowTsx.RightContent>
              </RowTsx>
            );
          }}</For>
        </Section>
      </Show>
    </>
  );
}
