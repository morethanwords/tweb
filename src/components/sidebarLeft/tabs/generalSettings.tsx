import {createSignal, For, onCleanup, onMount, Show} from 'solid-js';
import {GrowHeightReveal} from '@helpers/solid/animations';
import Section from '@components/section';
import Row from '@components/rowTsx';
import RangeSettingSelector from '@components/rangeSettingSelector';
import RadioFieldTsx from '@components/radioFieldTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Modes from '@config/modes';
import {i18n, LangPackKey} from '@lib/langPack';
import I18n from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {useAppSettings} from '@stores/appSettings';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import IS_GEOLOCATION_SUPPORTED from '@environment/geolocationSupport';
import {StateSettings} from '@config/state';
import {AccentPreset, getAccentPresetsForBase, presetThemeId} from '@config/themePresets';
import {BaseTheme} from '@layer';
import Scrollable from '@components/scrollable2';
import themeController from '@helpers/themeController';
import liteMode from '@helpers/liteMode';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import eachMinute from '@helpers/eachMinute';
import fastSmoothScroll from '@helpers/fastSmoothScroll';
import ChatThemesPicker from '@components/chatThemesPicker';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import appDownloadManager from '@lib/appDownloadManager';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openSettingsTab from '@components/openSettingsTab';
import {restartWithA11y} from '@components/a11yRestart';
import A11yToggle from '@components/sidebarLeft/tabs/a11yToggle';
import useSpeechToTextAvailable from '@components/sidebarLeft/tabs/speechToTextAvailable';

const SettingsSection = () => {
  const [tab] = useSuperTab();
  const [appSettings, setAppSettings] = useAppSettings();
  const speechToTextAvailable = useSpeechToTextAvailable();

  const liteModeStatus = (): LangPackKey =>
    appSettings.liteMode.all ? 'Checkbox.Enabled' : 'Checkbox.Disabled';

  const liteModeStatusEl = new I18n.IntlElement();

  const onUpdate = () => {
    liteModeStatusEl.compareAndUpdate({key: liteModeStatus()});
  };

  onMount(() => {
    onUpdate();
    ChatBackgroundStore.preloadWallPapers(rootScope.managers, appDownloadManager);
  });
  subscribeOn(rootScope)('settings_updated', onUpdate);

  return (
    <Section name="Settings">
      <RangeSettingSelector
        textLeft={i18n('TextSize')}
        textRight={(value) => '' + value}
        step={1}
        value={appSettings.messagesTextSize}
        minValue={12}
        maxValue={20}
        onChange={(value) => setAppSettings('messagesTextSize', value)}
      />
      <Row clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppChatBackgroundTab).open()}>
        <Row.Icon icon="appearance_filled" />
        <Row.Title>{i18n('ChatBackground')}</Row.Title>
      </Row>
      <Row clickable={() => tab.slider.createTab(hotReloadGuard.tabs.AppPowerSavingTab).open()}>
        <Row.Icon icon="sputnik_filled" />
        <Row.Title titleRight={liteModeStatusEl.element} titleRightSecondary>
          {i18n('LiteMode.EnableText')}
        </Row.Title>
      </Row>
      <Show when={speechToTextAvailable()}>
        <Row clickable={() => openSettingsTab(tab.slider, hotReloadGuard.tabs.AppSpeechToTextTab)}>
          <Row.Icon icon="microphone_filled" />
          <Row.Title>{i18n('SpeechToText.Title')}</Row.Title>
        </Row>
      </Show>
    </Section>
  );
};

const THEME_VARIANTS: [StateSettings['theme'], LangPackKey][] = [
  ['day', 'ThemeDay'],
  ['night', 'ThemeNight'],
  ['light', 'ThemeLight'],
  ['tinted', 'ThemeTinted'],
  ['system', 'AutoNightSystemDefault']
];

const ThemeSection = () => {
  const stateKey = joinDeepPath('settings', 'theme');

  const readThemeState = () => {
    const theme = themeController.getTheme();
    return {id: String(theme.id ?? ''), name: theme.name};
  };
  const [themeState, setThemeState] = createSignal(readThemeState(), {
    equals: (a, b) => a.id === b.id && a.name === b.name
  });
  subscribeOn(rootScope)('theme_changed', () => setThemeState(readThemeState()));

  const selectedThemeId = () => themeState().id;
  const pickerBaseTheme = (): BaseTheme['_'] => themeController.getBaseThemeForName(themeState().name);

  subscribeOn(rootScope)('settings_updated', ({key}) => {
    if(key === stateKey) {
      rootScope.dispatchEvent('theme_change');
    }
  });

  // Only the tinted base has accent-dependent wallpapers and surface colours, so only it can offer the accent picker.
  const [isDark, setIsDark] = createSignal(themeController.getResolvedThemeName() === 'tinted');
  subscribeOn(rootScope)('theme_changed', () => setIsDark(themeController.getResolvedThemeName() === 'tinted'));

  return (
    <Section name="ColorTheme">
      <ChatThemesPicker
        selectedId={selectedThemeId}
        baseTheme={pickerBaseTheme}
        onSelect={(theme) => themeController.applyNewTheme(theme)}
        recenterOnBaseChange
      />
      <form style={{'margin-top': '.5rem'}}>
        {THEME_VARIANTS.map(([value, langKey]) => (
          <Row>
            <Row.RadioField>
              <RadioFieldTsx name="theme" value={value} stateKey={stateKey} />
            </Row.RadioField>
            <Row.Title>{i18n(langKey)}</Row.Title>
          </Row>
        ))}
      </form>
      <GrowHeightReveal when={isDark()} appear={false} class="accent-picker-frame">
        <AccentPickerRow />
      </GrowHeightReveal>
    </Section>
  );
};

const hexFromInt = (n: number) => '#' + n.toString(16).padStart(6, '0');

const AccentPickerRow = () => {
  let scrollableEl: HTMLDivElement;

  const computeState = () => {
    const theme = themeController.getTheme();
    const base = themeController.getBaseThemeForName(theme.name);
    const presets = getAccentPresetsForBase(base);
    const isTinted = base === 'baseThemeTinted';
    let activeId = String(theme.id ?? '');
    // The factory tinted theme has an empty id but uses the first preset's blue colours. Mark that swatch active after a reset.
    if(isTinted && activeId === '' && presets.length) {
      activeId = presetThemeId(presets[0]);
    }
    return {presets, activeId, showDefault: !isTinted};
  };

  const [state, setState] = createSignal(computeState());

  const scrollActiveIntoView = () => {
    const active = scrollableEl?.querySelector<HTMLElement>('.accent-circle--active');
    if(!active) return;
    fastSmoothScroll({
      element: active,
      container: scrollableEl,
      axis: 'x',
      position: 'center'
    });
  };

  subscribeOn(rootScope)('theme_changed', () => {
    setState(computeState());
    queueMicrotask(scrollActiveIntoView);
  });

  const onDefault = () => themeController.resetActiveTheme();
  const onPreset = (preset: AccentPreset) => themeController.applyAccentPreset(preset);

  return (
    <Scrollable axis="x" class="accent-picker" ref={(el) => (scrollableEl = el)}>
      <Show when={state().showDefault}>
        <div
          class="accent-circle accent-circle--default"
          classList={{'accent-circle--active': state().activeId === ''}}
          onClick={onDefault}
          title="Default"
        >
          <div class="accent-circle__inner" />
        </div>
      </Show>
      <For each={state().presets}>{(preset) => {
        const accent = hexFromInt(preset.accent_color);
        const fill1 = hexFromInt(preset.message_colors[0] ?? preset.accent_color);
        const fill2 = preset.message_colors[1] !== undefined ? hexFromInt(preset.message_colors[1]) : fill1;
        return (
          <div
            class="accent-circle"
            classList={{'accent-circle--active': state().activeId === presetThemeId(preset)}}
            style={{
              '--accent-circle-ring': accent,
              '--accent-circle-fill-1': fill1,
              '--accent-circle-fill-2': fill2
            }}
            onClick={() => onPreset(preset)}
          >
            <div class="accent-circle__inner" />
          </div>
        );
      }}</For>
    </Scrollable>
  );
};

const DistanceUnitsSection = () => {
  const stateKey = joinDeepPath('settings', 'distanceUnit');
  const radios: [StateSettings['distanceUnit'], LangPackKey][] = [
    ['kilometers', 'DistanceUnitsKilometers'],
    ['miles', 'DistanceUnitsMiles']
  ];

  return (
    <Section name="DistanceUnitsTitle">
      <form>
        {radios.map(([value, langKey]) => (
          <Row>
            <Row.RadioField>
              <RadioFieldTsx name="distance-unit" value={value} stateKey={stateKey} />
            </Row.RadioField>
            <Row.Title>{i18n(langKey)}</Row.Title>
          </Row>
        ))}
      </form>
    </Section>
  );
};

const TimeFormatSection = () => {
  const stateKey = joinDeepPath('settings', 'timeFormat');
  const formats: [StateSettings['timeFormat'], LangPackKey][] = [
    ['h12', 'General.TimeFormat.h12'],
    ['h23', 'General.TimeFormat.h23']
  ];

  const items = formats.map(([format, langKey]) => {
    const [subtitle, setSubtitle] = createSignal<string>('');
    return {format, langKey, subtitle, setSubtitle};
  });

  const updateAll = () => {
    const date = new Date();
    items.forEach(({format, setSubtitle}) => {
      const str = date.toLocaleTimeString('en-us-u-hc-' + format, {
        hour: '2-digit',
        minute: '2-digit'
      });
      setSubtitle(str);
    });
  };

  updateAll();
  const cancel = eachMinute(updateAll);
  onCleanup(cancel);

  return (
    <Section name="General.TimeFormat">
      <form>
        {items.map(({format, langKey, subtitle}) => (
          <Row>
            <Row.RadioField>
              <RadioFieldTsx name="time-format" value={format} stateKey={stateKey} />
            </Row.RadioField>
            <Row.Title>{i18n(langKey)}</Row.Title>
            <Row.Subtitle>{subtitle()}</Row.Subtitle>
          </Row>
        ))}
      </form>
    </Section>
  );
};

const AccessibilitySection = () => {
  const [a11y, setA11y] = createSignal(Modes.a11y);

  return (
    <Section>
      <A11yToggle title="Experimental.A11y" checked={a11y()} onChange={setA11y} onRestart={() => restartWithA11y(a11y())} />
      <Show when={Modes.a11y}>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx stateKey={joinDeepPath('settings', 'increaseContrast')} toggle />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('GeneralSettings.IncreaseContrast')}</Row.Title>
          <Row.Subtitle>{i18n('GeneralSettings.IncreaseContrastInfo')}</Row.Subtitle>
        </Row>
      </Show>
    </Section>
  );
};

const GeneralSettings = () => {
  return (
    <>
      <SettingsSection />
      <ThemeSection />
      {IS_GEOLOCATION_SUPPORTED && <DistanceUnitsSection />}
      <TimeFormatSection />
      <AccessibilitySection />
    </>
  );
};

export default GeneralSettings;
