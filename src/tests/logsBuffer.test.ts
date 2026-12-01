import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {capture, clearLogBuffer, getLogEntries, setLogBufferEnabled} from '@lib/debug/logsBuffer';
import {LogTypes} from '@lib/logger';
import EventListenerBase from '@helpers/eventListenerBase';

describe('log buffer', () => {
  beforeEach(() => {
    setLogBufferEnabled(true);
    clearLogBuffer();
  });

  afterEach(() => {
    clearLogBuffer();
  });

  it('withholds what signs in or pays, whoever logged the object', () => {
    const exported = (prefix: string, ...args: any[]) => {
      clearLogBuffer();
      capture(LogTypes.Log, prefix, args);
      const [entry] = getLogEntries();
      expect(JSON.stringify(entry)).not.toContain('hidden');
      return entry.args[args.length - 1];
    };

    const NETWORKER = '[ACC-1-NET-2-C-0] [processMessage]', API = '[ACC-1-API]';
    expect(exported(NETWORKER, 'rpc result', {
      _: 'config',
      this_dc: 2,
      me_url_prefix: 'https://t.me/',
      autologin_token: 'hidden'
    })).toEqual({_: 'config', this_dc: 2, me_url_prefix: 'https://t.me/', autologin_token: '[secret]'});

    // * a link keeps where it goes, not what it carries
    expect(exported(NETWORKER, 'rpc result', {
      _: 'webViewResultUrl',
      query_id: '7',
      url: 'https://shop.example/app#tgWebAppData=hidden'
    })).toEqual({_: 'webViewResultUrl', query_id: '7', url: 'https://shop.example/app#…'});
    expect(exported(NETWORKER, 'rpc result', {
      _: 'urlAuthResultAccepted',
      url: 'https://shop.example/login?id=555001&hash=hidden#hidden'
    })).toEqual({_: 'urlAuthResultAccepted', url: 'https://shop.example/login?…'});

    // * the session may be in the path, and the stream key has a name like any other
    expect(exported(NETWORKER, 'rpc result', {
      _: 'payments.paymentVerificationNeeded',
      url: 'https://3ds.example/confirm/hidden'
    })).toEqual({_: 'payments.paymentVerificationNeeded', '…': '[secret]'});
    expect(exported(NETWORKER, 'rpc result', {
      _: 'phone.groupCallStreamRtmpUrl',
      url: 'rtmps://dc4-1.rtmp.t.me/s/',
      key: 'hidden'
    })).toEqual({_: 'phone.groupCallStreamRtmpUrl', '…': '[secret]'});

    // * bytes were never copied, and a flag or an error's number is no secret
    expect(exported(NETWORKER, 'rpc result', {
      _: 'auth.loginToken',
      token: new Uint8Array(32),
      code: 400,
      has_password: true
    })).toEqual({_: 'auth.loginToken', token: 'Uint8Array(32)', code: 400, has_password: true});

    expect(exported(API, 'Error', 400, 'PHONE_CODE_EXPIRED', 'auth.signIn', {
      phone_number: '15550001',
      phone_code_hash: 'hidden',
      phone_code: 'hidden'
    })).toEqual({phone_number: '15550001', phone_code_hash: '[secret]', phone_code: '[secret]'});

    expect(exported(NETWORKER, 'call', 'payments.sendPaymentForm', {
      form_id: '1',
      credentials: {_: 'inputPaymentCredentials', data: {_: 'dataJSON', data: '{"token":"hidden"}'}}
    })).toEqual({form_id: '1', credentials: '[secret]'});
  });

  it('keeps the app timeline when the networkers flood the buffer', () => {
    capture(LogTypes.Log, '[ACC-1-UPDATES] [processUpdate]', ['before']);
    for(let i = 0; i < 10000; ++i) {
      capture(LogTypes.Debug, '[ACC-1-NET-2-C-0] [scheduleRequest]', ['delay', i]);
    }
    capture(LogTypes.Log, '[ACC-1-MESSAGES]', ['after']);

    const entries = getLogEntries();
    const app = entries.filter((entry) => !entry.prefix.includes('-NET-'));
    expect(app.map((entry) => entry.args[0])).toEqual(['before', 'after']);
    expect(entries.length - app.length).toBe(4000);

    for(let i = 1; i < entries.length; ++i) {
      expect(entries[i].t).toBeGreaterThanOrEqual(entries[i - 1].t);
    }
  });

  it('records a throwing listener and still runs the ones after it', () => {
    const target = new EventListenerBase<{update: (value: number) => void}>();
    const received: number[] = [];
    target.addEventListener('update', () => {
      throw new Error('handler died');
    });
    target.addEventListener('update', (value) => received.push(value));

    target.dispatchEvent('update', 1);

    expect(received).toEqual([1]);
    const error = getLogEntries().find((entry) => entry.prefix === '[EVENTS]');
    expect(error?.level).toBe(LogTypes.Error);
    expect(error?.args[0]).toBe('listener error');
    expect(error?.args[1]).toBe('update');
    expect(error?.args[2]?.message).toBe('handler died');
  });
});
