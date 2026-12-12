/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch} from 'solid-js';
import Modes from '@config/modes';
import anchorCallback from '@helpers/dom/anchorCallback';
import cancelEvent from '@helpers/dom/cancelEvent';
import formatBytes from '@helpers/formatBytes';
import clamp from '@helpers/number/clamp';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import I18n, {i18n} from '@lib/langPack';
import {
  deleteAllTinyAsrModels,
  getTinyAsrBases,
  getTinyAsrModel,
  getTinyAsrModels,
  getTinyAsrModelsOverview,
  getTinyAsrVariants,
  onTinyAsrCatalogChange,
  onTinyAsrStoreChange,
  refreshTinyAsrCatalog,
  whenTinyAsrCatalogReady,
  type TinyAsrModelStatus
} from '@lib/dictation/tinyasr';
import {servesBase} from '@lib/dictation/tinyasr/catalog';
import {isTinyAsrDownloading} from '@lib/dictation/tinyasr/transfers';
import {hasTinyAsrCatalog, isSpeechToTextAllowed, onSpeechToTextAvailabilityChange} from '@lib/dictation/speechAvailability';
import {
  getDictationVariant,
  getEnabledDictationLanguages,
  getVoiceTranscriptionMode,
  isDictationAutoDetect,
  isLiveTextEnabled,
  onDictationPreferencesChange,
  selectDictationLanguage,
  setDictationAutoDetect,
  setDictationLanguageEnabled,
  setDictationVariant,
  setLiveTextEnabled,
  setVoiceTranscriptionMode,
  type VoiceTranscriptionMode
} from '@lib/dictation/dictationPreferences';
import {
  downloadDictationModel,
  getDictationModelDownload,
  getDownloadingDictationModels,
  onDictationDownloadsChange,
  onDictationDownloadsProgress
} from '@lib/dictation/modelDownloads';
import usePremium from '@stores/premium';
import {getLanguageName, getVariantFullName, getVariantName} from '@components/chat/dictation/languageNames';
import {toastModelDownloadFailed} from '@components/chat/dictation/modelDownloadToast';
import A11yButton from '@components/a11yButton';
import Button from '@components/buttonTsx';
import {createButtonMenuSelect} from '@components/buttonMenuSelect';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import confirmationPopup from '@components/confirmationPopup';
import FeatureRows from '@components/featureRows';
import Icon from '@components/icon';
import {IconTsx} from '@components/iconTsx';
import {ProgressCircleSVG} from '@components/progressCircleSVG';
import RadioFieldTsx from '@components/radioFieldTsx';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {toast} from '@components/toast';
import {createTranscriptionPremiumLink} from '@components/transcriptionPremium';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import styles from '@components/sidebarLeft/tabs/speechToText.module.scss';

const SpeechToText = () => {
  const [tab] = useSuperTab();
  const promiseCollector = usePromiseCollector();
  const isPremium = usePremium();
  const [version, setVersion] = createSignal(0);
  const bump = () => setVersion((version) => version + 1);
  const [catalog, setCatalog] = createSignal(0);
  const [statuses, setStatuses] = createSignal(new Map<string, TinyAsrModelStatus>());
  const [sizes, setSizes] = createSignal(new Map<string, number>());
  const [anyInstalled, setAnyInstalled] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal('');

  const models = createMemo(() => (catalog(), getTinyAsrModels()));
  const bases = createMemo(() => (catalog(), getTinyAsrBases()));
  // A row reads its pack and variants at creation, so a change to either must recreate it even when its base language stays the same.
  const ROW_KEY_SEPARATOR = '\n';
  const rowKeys = createMemo(() => bases().map((base) => {
    return [base, getTinyAsrModel(base)?.id, ...getTinyAsrVariants(base)].join(ROW_KEY_SEPARATOR);
  }));
  const hasCatalog = createMemo(() => (catalog(), hasTinyAsrCatalog()));
  const allowed = createMemo(() => (catalog(), isSpeechToTextAllowed()));

  let statusesRequest = 0;
  const loadStatuses = async() => {
    const request = ++statusesRequest;
    const {models: entries, anyInstalled: installed} = await getTinyAsrModelsOverview().catch(() => ({
      models: getTinyAsrModels().map((model) => ({id: model.id, status: 'missing' as TinyAsrModelStatus, bytes: 0})),
      anyInstalled: false
    }));
    if(request !== statusesRequest) return;
    setStatuses(new Map(entries.map(({id, status}) => [id, status])));
    setSizes(new Map(entries.map(({id, bytes}) => [id, bytes])));
    setAnyInstalled(installed);
  };
  promiseCollector.collect(whenTinyAsrCatalogReady().catch(noop).then(() => {
    setCatalog((version) => version + 1);
    return loadStatuses();
  }));
  onMount(() => void refreshTinyAsrCatalog({force: true}).catch(noop));

  const onCatalogChange = () => {
    setCatalog((version) => version + 1);
    void loadStatuses();
  };
  onCleanup(onTinyAsrCatalogChange(onCatalogChange));
  onCleanup(onTinyAsrStoreChange(() => void loadStatuses()));
  onCleanup(onSpeechToTextAvailabilityChange(() => setCatalog((version) => version + 1)));

  let downloading = new Set<string>();
  onCleanup(onDictationPreferencesChange(bump));
  onCleanup(onDictationDownloadsChange(() => {
    const now = new Set(getDownloadingDictationModels());
    if(now.size !== downloading.size || [...downloading].some((id) => !now.has(id))) void loadStatuses();
    downloading = now;
    bump();
  }));
  onCleanup(onDictationDownloadsProgress(bump));

  // iOS shows Delete All while downloads go: it cancels them
  const anyDownloading = createMemo(() => (version(), isTinyAsrDownloading()));
  const isInstalled = (modelId: string) => !!statuses().get(modelId) && statuses().get(modelId) !== 'missing';
  const isDownloaded = (base: string) => models().some((model) => servesBase(model, base) && isInstalled(model.id));
  const installedBases = createMemo(() => bases().filter(isDownloaded));
  const autoDetect = createMemo(() => (version(), isDictationAutoDetect()));
  const enabled = createMemo(() => (version(), getEnabledDictationLanguages(installedBases())));
  const liveText = createMemo(() => (version(), isLiveTextEnabled()));
  const transcriptionMode = createMemo(() => (version(), getVoiceTranscriptionMode(isPremium())));

  const download = async(base: string) => {
    if(!isSpeechToTextAllowed()) return;
    const model = getTinyAsrModel(base);
    const name = getLanguageName(base);
    try {
      await downloadDictationModel(model.id, {manual: true});
      setAnnouncement(I18n.format('SpeechToText.AccDownloaded', true, [name]));
    } catch(err) {
      if((err as Error)?.name === 'AbortError') return;
      toastModelDownloadFailed(base, name);
    }
  };

  let autoDetectRow: HTMLElement;
  const deleteAll = wrapAsyncClickHandler(async() => {
    try {
      await confirmationPopup({
        titleLangKey: 'SpeechToText.DeleteAllModels',
        descriptionLangKey: 'SpeechToText.DeleteAllModelsText',
        button: {langKey: 'Delete', isDanger: true}
      });
    } catch{
      return;
    }

    await deleteAllTinyAsrModels().catch(noop);
    await loadStatuses();
    const active = autoDetectRow?.ownerDocument.activeElement;
    if(Modes.a11y && autoDetectRow?.isConnected && !anyInstalled() && (!active || active === autoDetectRow.ownerDocument.body || !active.isConnected)) {
      autoDetectRow.focus();
    }
  });

  const showPrivacySheet = () => {
    const session = getManagersSession(tab.managers);
    const stack = tab.slider.getHistory();
    void import('@components/popups/speechPrivacy').then(({default: showSpeechPrivacySheet}) => {
      if(!isSessionLeaving(session) && stack[stack.length - 1] === tab) showSpeechPrivacySheet();
    });
  };

  const learnMoreLink = () => {
    const link = anchorCallback(showPrivacySheet);
    link.append(i18n('LearnMore'), Icon('next', styles.learnMoreArrow));
    return link;
  };

  const showCloudPremiumToast = () => {
    const content = document.createElement('span');
    const link = createTranscriptionPremiumLink();
    link.append(i18n('SpeechToText.View'));
    content.append(i18n('SpeechToText.TranscriptionCloudPremium'), ' ', link);
    toast(content);
  };

  const pickTranscriptionMode = (mode: VoiceTranscriptionMode, event: Event) => {
    if(mode === 'cloud' && !isPremium()) {
      const input = event.target as HTMLInputElement;
      input.checked = false;
      const device = input.form?.querySelector<HTMLInputElement>('input[value="device"]');
      if(device) device.checked = true;
      showCloudPremiumToast();
      return;
    }

    setVoiceTranscriptionMode(isPremium(), mode);
  };

  const LanguageRow = (props: {base: string}) => {
    const {base} = props;
    const model = getTinyAsrModel(base);
    const variants = getTinyAsrVariants(base);
    const hasVariants = variants.length > 1;
    const variant = createMemo(() => (version(), getDictationVariant(base)));
    const name = getLanguageName(base);
    const fullName = () => hasVariants ? getVariantFullName(variant()) : name;

    const downloaded = () => isDownloaded(base);
    const progress = createMemo(() => (version(), getDictationModelDownload(model.id)));
    const updatable = () => downloaded() && !progress() && statuses().get(model.id) === 'update';
    const on = () => downloaded() && !autoDetect() && enabled().includes(base);
    const percent = () => {
      const {loaded, total} = progress();
      return total ? Math.min(100, Math.floor(loaded / total * 100)) : 0;
    };
    const size = () => {
      if(downloaded()) return;
      const bytes = sizes().get(model.id);
      return bytes ? formatBytes(bytes).textContent : undefined;
    };
    const subtitle = () => progress() ? I18n.format('SpeechToText.LangDownloading', true, [percent()]) :
      downloaded() ? I18n.format('SpeechToText.LangDownloaded', true) :
      undefined;
    const label = () => [
      fullName(),
      size(),
      progress() ? I18n.format('SpeechToText.AccDownloading', true, [percent()]) :
        !downloaded() ? I18n.format('SpeechToText.AccNotDownloaded', true) :
        updatable() ? I18n.format('SpeechToText.AccUpdateAvailable', true) :
        undefined
    ].filter(Boolean).join(', ');

    const onClick = () => {
      if(!downloaded()) {
        if(!progress()) void download(base);
      } else if(autoDetect()) {
        selectDictationLanguage(base);
      } else {
        setDictationLanguageEnabled(base, !enabled().includes(base), enabled());
      }
    };

    let anchor: HTMLElement, nameControl: HTMLElement;
    const [menuOpen, setMenuOpen] = createSignal(false);
    const variantsMenu = hasVariants && createButtonMenuSelect<string>({
      direction: 'bottom-left',
      floatingDirection: 'bottom-start',
      floatingOptions: {constrainHeight: true},
      single: true,
      get value() {
        return [variant()];
      },
      options: variants,
      optionKey: (tag) => tag,
      onValueChange: ([tag]) => tag && setDictationVariant(base, tag),
      onToggleMenu: setMenuOpen,
      renderOption: (option) => (
        <>
          <div class="btn-menu-item-text">{getVariantFullName(option.option)}</div>
          {option.chosen && <IconTsx icon="check" class="btn-menu-item-icon-right" />}
        </>
      )
    });

    return (
      <Row as="div" clickable={onClick}>
        <Row.Title>
          <span class={styles.title}>
            <span
              ref={nameControl}
              class={styles.name}
              role={downloaded() ? 'checkbox' : 'button'}
              aria-checked={downloaded() ? on() : undefined}
              aria-label={label()}
              tabIndex={Modes.a11y ? 0 : undefined}
              onKeyDown={buttonKeyDown}
            >
              {name}
            </span>
            <Show when={hasVariants}>
              <A11yButton
                ref={anchor}
                as="span"
                class={styles.variant}
                aria-haspopup="listbox"
                aria-expanded={menuOpen()}
                aria-label={`${I18n.format('SpeechToText.AccVariants', true)}: ${getVariantName(variant())}`}
                onClick={(e) => {
                  cancelEvent(e);
                  void variantsMenu.open(anchor);
                }}
              >
                <span class={styles.variantName} dir="auto">{getVariantName(variant())}</span>
                <IconTsx icon="down" class={styles.variantArrow} />
              </A11yButton>
            </Show>
          </span>
        </Row.Title>
        <Show when={subtitle() || size()}>
          <Row.Subtitle>
            {/* * the name above says all of it */}
            <span aria-hidden="true" dir={subtitle() ? 'auto' : 'ltr'}>{subtitle() || size()}</span>
          </Row.Subtitle>
        </Show>
        <Row.RightContent>
          <Switch>
            <Match when={progress()}>
              <span class={styles.spinner} aria-hidden="true">
                <ProgressCircleSVG
                  progress={clamp(percent() / 100, .1, .9)}
                  stroke="var(--primary-color)"
                  strokeThickness={1 / 6}
                  animate={liteMode.isAvailable('animations')}
                />
              </span>
            </Match>
            <Match when={(!downloaded() || updatable()) && allowed()}>
              <Button
                as={Modes.a11y ? 'button' : 'div'}
                class="btn-primary btn-color-primary btn-control btn-control-small"
                text={downloaded() ? 'SpeechToText.Update' : 'SpeechToText.Download'}
                aria-label={`${downloaded() ? I18n.format('SpeechToText.Update', true) : I18n.format('SpeechToText.Download', true)}, ${fullName()}`}
                onClick={(e) => {
                  cancelEvent(e);
                  if(Modes.a11y) {
                    const button = e.currentTarget as HTMLElement;
                    if(button.contains(button.ownerDocument.activeElement)) nameControl.focus();
                  }
                  void download(base);
                }}
              />
            </Match>
            <Match when={on()}>
              <IconTsx icon="check" class={styles.check} />
            </Match>
          </Switch>
        </Row.RightContent>
      </Row>
    );
  };

  return (
    <>
      <Section>
        <FeatureRows
          rows={[{
            icon: 'microphone',
            title: i18n('SpeechToText.FeatureDictationTitle'),
            subtitle: i18n('SpeechToText.FeatureDictationText')
          }, {
            icon: 'lock',
            title: i18n('SpeechToText.FeaturePrivateTitle'),
            subtitle: (
              <>
                {i18n('SpeechToText.FeaturePrivateText')}
                {/* * a text link, as the app's other links in text: underlined under the mouse, a plate around it pressed */}
                <div class={styles.learnMore}>{learnMoreLink()}</div>
              </>
            )
          }]}
        />
      </Section>
      <Section caption="SpeechToText.LiveTextInfo">
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx checked={liveText()} onChange={setLiveTextEnabled} toggle />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('SpeechToText.LiveText')}</Row.Title>
        </Row>
      </Section>
      <Show when={hasCatalog() || anyInstalled() || anyDownloading()}>
        <Section name="SpeechToText.Languages">
          <Show when={hasCatalog()}>
            <Row
              ref={autoDetectRow}
              clickable={() => setDictationAutoDetect(!autoDetect())}
              role="checkbox"
              aria-checked={autoDetect()}
              tabIndex={Modes.a11y ? 0 : undefined}
            >
              <Row.Title>{i18n('SpeechToText.AutoDetect')}</Row.Title>
              <Row.RightContent>
                <Show when={autoDetect()}>
                  <IconTsx icon="check" class={styles.check} />
                </Show>
              </Row.RightContent>
            </Row>
            <For each={rowKeys()}>
              {(key) => <LanguageRow base={key.split(ROW_KEY_SEPARATOR)[0]} />}
            </For>
          </Show>
          <Show when={anyInstalled() || anyDownloading()}>
            <Button
              as={Modes.a11y ? 'button' : 'div'}
              class="btn-primary btn-transparent danger"
              icon="delete"
              text="SpeechToText.DeleteAllModels"
              onClick={() => void deleteAll()}
            />
          </Show>
        </Section>
      </Show>
      <Section name="SpeechToText.TranscriptionHeader" caption="SpeechToText.TranscriptionInfo">
        <form>
          <Row>
            <Row.RadioField>
              <RadioFieldTsx
                name="speech-transcription"
                value="device"
                checked={transcriptionMode() === 'device'}
                onChange={(checked, event) => checked && pickTranscriptionMode('device', event)}
              />
            </Row.RadioField>
            <Row.Title>{i18n('SpeechToText.TranscriptionOnDevice')}</Row.Title>
          </Row>
          <Row
            clickable={(event) => {
              if(isPremium()) return;
              cancelEvent(event);
              showCloudPremiumToast();
            }}
          >
            <Row.RadioField>
              <RadioFieldTsx
                name="speech-transcription"
                value="cloud"
                checked={transcriptionMode() === 'cloud'}
                locked={!isPremium()}
                onChange={(checked, event) => checked && pickTranscriptionMode('cloud', event)}
              />
            </Row.RadioField>
            <Row.Title>{i18n('SpeechToText.TranscriptionCloud')}</Row.Title>
          </Row>
        </form>
      </Section>
      <div class="sr-only" aria-live="polite">{announcement()}</div>
    </>
  );
};

export default SpeechToText;
