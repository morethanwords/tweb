import fs from 'node:fs';
import path from 'node:path';
import type {MessageMedia} from '@layer';

export const WIDGET_FIXTURES = path.resolve(__dirname, '../../lib/widgetSandbox/fixtures');

export const widgetFixtureFiles = (dir = WIDGET_FIXTURES): string[] => fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? widgetFixtureFiles(file) : entry.name.endsWith('.html') ? [file] : [];
});

export const makeWidgetMedia = (fields: Partial<MessageMedia.messageMediaWidget> = {}): MessageMedia.messageMediaWidget => ({
  _: 'messageMediaWidget',
  pFlags: {},
  width: 0,
  height: 0,
  payload: new Uint8Array(),
  ...fields
});
