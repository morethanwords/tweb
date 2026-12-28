import {createMemo, createSignal, For} from 'solid-js';
import {Portal} from 'solid-js/web';
import {I18nTsx} from '@helpers/solid/i18n';
import anchorCallback from '@helpers/dom/anchorCallback';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import useIsConfirmationNeededOnClose from '@hooks/useIsConfirmationNeededOnClose';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import SaveButton from '@components/saveButton';
import Section from '@components/section';
import toastError from '@components/toastError';
import SettingsTabLottieAnimation from '@components/settingsTabLottieAnimation';
import RadioFieldTsx from '@components/radioFieldTsx';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {AppMessagesAutoDeleteTab} from '@components/solidJsTabs/tabs';
import Space from '@components/space';
import {findExistingOrCreateCustomOption, findMatchingCustomOption, getDefaultOptions, Option} from '@components/sidebarLeft/tabs/autoDeleteMessages/options';
import showAutoDeleteMessagesCustomTimePopup from '@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup';
import applyAutoDeleteToChats from '@components/applyAutoDeleteToChats';


const AutoDeleteMessages = () => {
  const {Row, HotReloadGuard, i18n} = useHotReloadGuard();

  const [tab] = useSuperTab<typeof AppMessagesAutoDeleteTab>();

  const initialPeriod = findMatchingCustomOption(tab.payload.period)?.value || tab.payload.period;

  const defaultOptions: Option[] = getDefaultOptions({
    offLabel: () => i18n('Off')
  });

  const [period, setPeriod] = createSignal(initialPeriod);
  const [savedPeriod, setSavedPeriod] = createSignal(initialPeriod);

  const hasChanges = createMemo(() => period() !== savedPeriod());

  const options = createMemo(() => {
    const result = [...defaultOptions];
    const localPeriod = period();

    for(let i = defaultOptions.length - 1; i >= 0; i--) {
      const value = defaultOptions[i].value;

      if(localPeriod === value) break;

      if(localPeriod > value) {
        result.splice(
          i + 1, 0,
          findExistingOrCreateCustomOption(localPeriod)
        );
        break;
      }
    }

    return result;
  });

  const save = async() => {
    if(!hasChanges()) return;

    const {managers} = tab;
    const value = period();
    try {
      await managers.appPrivacyManager.setDefaultAutoDeletePeriod(value);
    } catch(err) {
      toastError(err as ApiError, 'save auto-delete period error', managers);
      return;
    }

    tab.payload.onSaved(value);
    setSavedPeriod(value);
    // another period picked meanwhile is still to be saved
    if(!hasChanges()) {
      tab.close();
    }
  };
  const saveSettings = wrapAsyncClickHandler(save);

  tab.isConfirmationNeededOnClose = useIsConfirmationNeededOnClose({
    descriptionLangKey: 'UnsavedChangesDescription.Privacy',
    hasChanges,
    // * not the button's, which skips a press while the period picked before is being saved: the screen closes over this one
    saveAllSettings: save
  });

  const onOptionClick = (option: Option) => {
    setPeriod(option.value);
  };

  const onCustomOptionClick = () => {
    showAutoDeleteMessagesCustomTimePopup({
      HotReloadGuard,
      descriptionLangKey: 'AutoDeleteMessages.InfoDefault',
      onFinish: (value) => {
        setPeriod(value);
      },
      period: period()
    });
  };

  const applyToExistingLink = anchorCallback(() => applyAutoDeleteToChats(tab.managers, period()));

  return (
    <>
      <Portal mount={tab.header}>
        <SaveButton hasChanges={hasChanges()} onClick={() => void saveSettings()} />
      </Portal>


      <Space amount='1rem' />
      <SettingsTabLottieAnimation name="UtyanDisappear" />
      <Space amount='2rem' />

      <Section name='AutoDeleteMessages.SectionTitle' caption={i18n('GlobalAutoDeleteInfo', [applyToExistingLink])}>
        <For each={options()}>
          {(option) => (
            <Row>
              <Row.RadioField>
                <RadioFieldTsx
                  checked={period() === option.value}
                  name="auto-delete-period"
                  value={String(option.value)}
                  onChange={(checked) => checked && onOptionClick(option)}
                />
              </Row.RadioField>
              <Row.Title>{option.label()}</Row.Title>
            </Row>
          )}
        </For>
        <Row clickable={onCustomOptionClick}>
          <Row.Icon icon='tools' />
          <Row.Title>
            <I18nTsx key='AutoDeleteMessages.SetOtherTime' />
          </Row.Title>
        </Row>
      </Section>
    </>
  );
};

export default AutoDeleteMessages;
