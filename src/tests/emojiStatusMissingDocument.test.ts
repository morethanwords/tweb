import {describe, expect, it, vi} from 'vitest';
import type {EmojiStatus} from '@layer';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

/*
 * The server may not know a custom emoji (a deleted pack): the document the manager answers with is then
 * undefined, and neither an emoji status nor a topic's icon in plain text may throw on it.
 */

const getCustomEmojiDocument = vi.fn();
const wrapSticker = vi.fn();

vi.mock('@lib/rootScope', () => ({
  default: {
    addEventListener: vi.fn(),
    managers: {
      acknowledged: {appEmojiManager: {getCustomEmojiDocument}},
      appEmojiManager: {getCustomEmojiDocument}
    }
  }
}));

vi.mock('@components/wrappers/sticker', () => ({
  default: (options: any) => wrapSticker(options)
}));

describe('a custom emoji whose document is missing', () => {
  const wrapStatus = async(cached: boolean) => {
    getCustomEmojiDocument.mockReturnValue(Promise.resolve({cached, result: Promise.resolve(undefined)}));
    const {default: wrapEmojiStatus} = await import('@components/wrappers/emojiStatus');
    const emojiStatus: EmojiStatus.emojiStatus = {_: 'emojiStatus', document_id: 'doc'};
    return wrapEmojiStatus({emojiStatus, wrapOptions: {middleware: (() => true) as any}});
  };

  it('leaves an emoji status empty instead of throwing', async() => {
    const wrapped = wrapStatus(true);

    await expect(wrapped).resolves.toBeInstanceOf(HTMLElement);
    expect((await wrapped).classList.contains('emoji-status')).toBe(true);
    expect(wrapSticker).not.toHaveBeenCalled();
  });

  it('leaves no rejection behind when the status does not wait for the document', async() => {
    let container: HTMLElement;
    const unhandled = await collectUnhandledRejections(async() => {
      container = await wrapStatus(false);
    });

    expect(container.classList.contains('emoji-status')).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('gives a topic icon in plain text as an empty string', async() => {
    // * some of what the module pulls in asks the network on load
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    stubBrowserGlobals();
    getCustomEmojiDocument.mockReturnValue(Promise.resolve(undefined));
    const {wrapTopicIcon} = await import('@components/wrappers/messageActionTextNewUnsafe');

    await expect(wrapTopicIcon({topic: {icon_emoji_id: '5'} as any, plain: true} as any)).resolves.toBe('');
  });
});
