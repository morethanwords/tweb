import type {MessageMedia} from '@layer';
import {zlibSync} from 'fflate';

const FIXTURES = import.meta.glob<string>('./fixtures/**/*.html', {query: '?raw', import: 'default'});
const FIXTURE_PREFIX = './fixtures/';
const GROUP_ORDER = ['showcase', 'interactive', 'bot-demos', 'resize', 'safe-area', 'defaults', 'conformance', 'compat', 'bench', 'attacks'];

export function listWidgetFixtures() {
  const groupIndex = (name: string) => GROUP_ORDER.indexOf(name.slice(0, name.indexOf('/')));
  return Object.keys(FIXTURES)
  .map((path) => path.slice(FIXTURE_PREFIX.length, -'.html'.length))
  .sort((a, b) => groupIndex(a) - groupIndex(b) || a.localeCompare(b));
}

export async function loadWidgetFixture(name: string) {
  const load = FIXTURES[FIXTURE_PREFIX + name + '.html'];
  if(!load) throw new Error(`no widget fixture "${name}"; see listWidgetFixtures()`);
  return load();
}

export function widgetMedia(html: string, width = 0, height = 0): MessageMedia.messageMediaWidget {
  return {_: 'messageMediaWidget', pFlags: {}, width, height, payload: zlibSync(new TextEncoder().encode(html), {level: 9})};
}
