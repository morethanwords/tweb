/*
 * Enabled plugins, installed in this order by `src/pages/bootstrapIm.ts`.
 * To disable one, drop it from the list — nothing else references it.
 */

import type {InstalledPlugin, Plugin} from '@/plugins/sdk/plugin';
import {disposeAllPlugins, installPlugins} from '@/plugins/sdk/plugin';
import aiTranslate from '@/plugins/aiTranslate';

export const PLUGINS: Plugin[] = [
  aiTranslate
];

let installing: Promise<InstalledPlugin[]>;

export default function installAllPlugins() {
  return installing ??= installPlugins(PLUGINS);
}

// HMR boundary: an edit anywhere under src/plugins/ swaps the plugins in place
// instead of reloading the page — the old ones are disposed (filters, slots
// and prototype patches undone), the new ones installed. Inputs built before
// the swap keep what the old version attached to them.
if(import.meta.hot) {
  if(import.meta.hot.data.installed) installAllPlugins();
  import.meta.hot.dispose((data) => {
    data.installed = !!installing;
    disposeAllPlugins();
  });
  import.meta.hot.accept();
}
