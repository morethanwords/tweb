import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

import getWebPageActionOnClick from '@components/chat/getWebPageActionOnClick';
import type {WebPage} from '@layer';

const SENDER = (61004386).toPeerId();
const CALL_URL = 'https://t.me/call/ON9EHGLaogOp2uBOt1R6C7XOunc';

const makeWebPage = (type: string, url = CALL_URL) => ({
  _: 'webPage',
  id: '1',
  hash: 0,
  type,
  url,
  display_url: url
}) as any as WebPage;

describe('web page action on click', () => {
  let dispatched: HTMLAnchorElement[];

  beforeEach(() => {
    dispatched = [];
    (window as any).call = (element: HTMLAnchorElement) => dispatched.push(element);
  });

  it('hands the internal handler an anchor carrying the message sender', () => {
    const onClick = getWebPageActionOnClick(makeWebPage('telegram_call'), ['telegram_call'], SENDER);
    expect(onClick).toBeTypeOf('function');

    onClick(new Event('click'));

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].href).toContain('/call/');
    expect(dispatched[0].getAttribute('safe')).toBe('1');
    expect(dispatched[0].dataset.fromId).toBe('' + SENDER);
  });

  it('leaves the anchor unstamped when the caller has no sender to name', () => {
    getWebPageActionOnClick(makeWebPage('telegram_call'), ['telegram_call'])(new Event('click'));

    expect(dispatched[0].dataset.fromId).toBeUndefined();
  });

  it('offers nothing for a preview type that is not actionable here', () => {
    expect(getWebPageActionOnClick(makeWebPage('photo'), ['telegram_call'], SENDER)).toBeUndefined();
  });

  it('offers no internal action for a preview on a longer host beginning with t.me', () => {
    const url = 'https://t.me.evil.com/call/ON9EHGLaogOp2uBOt1R6C7XOunc';
    expect(getWebPageActionOnClick(makeWebPage('telegram_call', url), ['telegram_call'], SENDER)).toBeUndefined();
    expect(dispatched).toHaveLength(0);
  });
});
