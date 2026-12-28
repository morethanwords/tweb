// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {describe, expect, test, vi} from 'vitest';
import type {Message} from '@layer';
import {applyLocalLangPack, installLocalStrings} from '@/tests/helpers/localLangPack';

const MARKUP_TITLE = '<img src=x onerror="window.copiedMarkupRan = true">';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({getPeerTitle: async() => MARKUP_TITLE})
}));
vi.mock('@helpers/date', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/date')>();
  return {
    ...actual,
    formatDate: (date: Date) => {
      const span = document.createElement('span');
      span.textContent = new Intl.DateTimeFormat('en', {dateStyle: 'short', timeStyle: 'short'}).format(date);
      return span;
    }
  };
});

import {createMessageCopyText, createMessageWithPreviousCopyText} from '@components/chat/bubbleParts/adminLogsResolver/copyTextHelpers';

describe('admin log copyTextHelpers', () => {
  test('a message withheld here gives its reason to copy, not its text nor the one before', async() => {
    const message = (text: string, withheld?: boolean) => ({
      _: 'message',
      message: text,
      pFlags: {},
      restriction_reason: withheld ? [{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}] : undefined
    }) as any as Message.message;

    const deleted = await createMessageCopyText(0, 1, message('Deleted', true), () => 'deleted');
    expect(deleted.text).toMatch(/\nNot available$/);

    const edited = await createMessageWithPreviousCopyText(0, 1, message('New', true), message('Old'), () => 'edited', () => 'Original');
    expect(edited.text).toMatch(/\nNot available$/);
  });

  test('a previous text that was empty is copied as such', async() => {
    installLocalStrings();
    const message = (text: string, rich_message?: object) => ({_: 'message', message: text, pFlags: {}, rich_message}) as any as Message.message;
    const copy = async(previous: Message.message) => {
      return (await createMessageWithPreviousCopyText(0, 1, message('New'), previous, () => 'edited', () => 'Original')).text;
    };

    expect(await copy(message(''))).toMatch(/\nNew\n\nOriginal:\nEmpty$/);
    // the text of a rich message is not in `message`
    expect(await copy(message('', {_: 'richMessage', blocks: []}))).not.toContain('Empty');
  });

  test('an admin log copy holds the actor\'s name as text', async() => {
    const message = (text: string): Message.message => ({
      _: 'message',
      id: 1,
      date: 0,
      peer_id: {_: 'peerUser', user_id: 1},
      message: text,
      pFlags: {}
    });
    const results = [
      await createMessageCopyText(0, 1, message('Deleted'), (peerTitle) => `${peerTitle} deleted`),
      await createMessageWithPreviousCopyText(
        0, 1, message('New'), message('Old'), (peerTitle) => `${peerTitle} edited`, () => 'Original'
      )
    ];

    const copied = results.map(({text, html}) => {
      const template = document.createElement('template');
      template.innerHTML = html || '';
      return {text, images: template.content.querySelectorAll('img').length, content: template.content.textContent};
    });

    expect(copied[0].text).toMatch(/\nDeleted$/);
    expect(copied[0].text.startsWith(`${MARKUP_TITLE} deleted [`)).toBe(true);
    expect(copied[0].content).toContain(`${MARKUP_TITLE} deleted [`);
    expect(copied[1].text).toMatch(/\nNew\n\nOriginal:\nOld$/);
    expect(copied[1].content).toContain(`${MARKUP_TITLE} edited [`);
    for(const {images} of copied) {
      expect(images).toBe(0);
    }
  });
});

describe('admin log of a member tag', () => {
  test('a tag given to a member without one is named', async() => {
    const {resolveAdminLog} = await import('@components/chat/bubbleParts/adminLogsResolver');
    applyLocalLangPack();

    const text = (prev_rank: string, new_rank: string) => {
      const entry = resolveAdminLog({
        isBroadcast: false,
        event: {_: 'channelAdminLogEvent', id: 1, date: 0, user_id: 1, action: {_: 'channelAdminLogEventActionParticipantEditRank', user_id: 2, prev_rank, new_rank}},
        makePeerTitle: (peerId: PeerId) => `#${peerId}`
      } as any);
      const content: HTMLElement = (entry as any).Content();
      expect([...content.querySelectorAll('[dir=auto]')].map((tag) => tag.textContent)).toEqual([prev_rank, new_rank].filter(Boolean));
      return content.textContent;
    };

    expect(text('', 'Editor')).toBe('#1 set #2’s tag to «Editor»');
    expect(text('Editor', 'Chief')).toBe('#1 changed #2’s tag from «Editor» to «Chief»');
    expect(text('Editor', '')).toBe('#1 removed #2’s «Editor» tag');
  });
});
