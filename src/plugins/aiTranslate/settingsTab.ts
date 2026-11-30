import {scaffoldSolidJSTab} from '@components/solidJsTabs/scaffoldSolidJSTab';

/**
 * Declared here rather than in `solidJsTabs/tabs.ts`, so it stays out of the
 * generated settings-search index (which only scans that file) — the price of
 * not touching core is that the tab is not searchable.
 */
export const AiTranslateSettingsTab = scaffoldSolidJSTab({
  title: 'Telegram.GeneralSettingsViewController' as any,
  getComponentModule: () => import('@/plugins/aiTranslate/settingsTabContent')
});
