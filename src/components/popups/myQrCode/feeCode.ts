import {Accessor, batch, createEffect, createMemo, createSignal, on, onCleanup, untrack} from 'solid-js';
import rootScope from '@lib/rootScope';
import {AppManagers} from '@lib/managers';
import type {LangPackKey} from '@lib/langPack';
import tsNow from '@helpers/tsNow';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {toastNew} from '@components/toast';
import {freeLink, isExpiring} from '@components/popups/myQrCode/link';
import {createCountdown} from '@components/popups/myQrCode/countdown';

export type FeeMode = 'fee' | 'temporary' | 'permanent';

type Code = {token: string, url?: string, expires?: number};
type AskParams = {revoke?: boolean, temporary: boolean};
type Ask = {params: AskParams, startsMinute?: boolean, replacement?: boolean};

// The free minute starts when the requested code arrives. Rotating that code during the minute must preserve the original deadline.
export const FREE_SECONDS = 60;
// `QrShareServer`: a temporary code is replaced every 30 s, and 5 s before it expires; a replacement that fails is tried
// again a while later, and says nothing (the code on screen stays)
const ROTATION_MS = 30_000;
const ROTATION_MARGIN = 5;
const ROTATION_RETRY_MS = 3000;

export default function createFeeCode(options: {
  managers: AppManagers,
  enabled: boolean,
  temporaryOnly: Accessor<boolean>,
  decided: Accessor<boolean>
}) {
  const {managers, enabled, temporaryOnly} = options;
  const [fee, setFee] = createSignal(0);
  const [mode, setMode] = createSignal<FeeMode>('fee');
  const [code, setCode] = createSignal<Code>();
  const [freeUntil, setFreeUntil] = createSignal<number>();
  // one ask at a time: `QrShareServer` cancels the one on its way, and as an ask sent cannot be taken back here, a newer
  // one waits for it instead - the newest of those waiting goes next. What an ask brings back is the server's code by
  // then, so it counts even when a newer ask waits: no revoke goes by unseen, and the code on screen is a live one.
  let running = false, waiting: Ask | undefined, generation = 0;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    waiting = undefined;
  });
  let token: Code | undefined, tokenTime = 0, codeUntil: number | undefined, lastTry = 0;

  const toast = (langPackKey: LangPackKey) => toastNew({langPackKey});

  const readFee = async() => {
    const settings = await managers.appPrivacyManager.getGlobalPrivacySettings();
    return Number(settings?.noncontact_peers_paid_stars || 0);
  };

  // Returning to the fee leaves issued codes alone, as on Android. Temporary codes expire on their own and the permanent code stays saved.
  const backToFee = (toastKey?: LangPackKey) => {
    ++generation;
    waiting = undefined;
    codeUntil = undefined;
    batch(() => {
      setMode('fee');
      setCode(undefined);
      setFreeUntil(undefined);
    });
    managers.appUsersManager.setKeptNoPaidMessagesTokenPermanent(false).catch(() => {});
    if(toastKey) toast(toastKey);
  };

  const startTimerWait = () => setFreeUntil(undefined);

  const take = (result: Code, {params, startsMinute}: Ask) => {
    token = result;
    tokenTime = Date.now();
    const current = untrack(mode);
    if(current === 'fee' || params.temporary !== (current === 'temporary')) {
      if(params.revoke && untrack(code) !== result) {
        codeUntil = undefined;
        setCode(undefined);
      }

      return;
    }

    batch(() => {
      setCode(result);
      if(!params.temporary) codeUntil = undefined;
      else if(startsMinute) setFreeUntil(codeUntil = tsNow(true) + FREE_SECONDS);
    });
  };

  const fail = ({params, replacement}: Ask) => {
    const shown = untrack(code);
    if(replacement && shown?.expires) return;
    if(!shown || !!shown.expires !== params.temporary) {
      backToFee('Error.AnError');
      return;
    }

    if(params.temporary && untrack(freeUntil) === undefined) {
      if(codeUntil === undefined) {
        backToFee('Error.AnError');
        return;
      }

      setFreeUntil(codeUntil);
    }

    toast('Error.AnError');
  };

  const run = async(ask: Ask) => {
    running = true;
    const started = generation;
    try {
      const result = await managers.appUsersManager.exportNoPaidMessagesToken(ask.params);
      if(!disposed) take({token: result.token, url: result.url, expires: result.expires}, ask);
    } catch{
      if(!disposed && !waiting && started === generation) fail(ask);
    } finally {
      running = false;
      const next = waiting;
      waiting = undefined;
      if(next) run(next);
    }
  };

  const request = (params: AskParams, startsMinute?: boolean, replacement?: boolean) => {
    ++generation;
    const ask = {params, startsMinute, replacement};
    if(running) waiting = ask;
    else run(ask);
  };

  const applyFee = (stars: number) => {
    setFee(stars);
    if(!stars && untrack(mode) !== 'fee') backToFee();
  };

  if(enabled) {
    subscribeOn(rootScope)('global_privacy_update', (settings) => {
      applyFee(Number(settings?.noncontact_peers_paid_stars || 0));
    });

    createEffect(on(options.decided, async(decided) => {
      if(!decided) return;
      const started = generation;
      try {
        const [stars, kept] = await Promise.all([readFee(), managers.appUsersManager.getKeptNoPaidMessagesToken()]);
        if(started !== generation) return;
        setFee(stars);
        if(!stars || !kept?.permanent || untrack(temporaryOnly)) return;
        token = {token: kept.token, url: kept.url};
        batch(() => {
          setMode('permanent');
          setCode(token);
        });
        request({temporary: false});
      } catch{}
    }));
  }

  const countdown = createCountdown(freeUntil, () => {
    if(untrack(mode) === 'temporary') backToFee('QRCode.NoPaid.Toast.Expired');
  });
  const left = () => mode() !== 'temporary' ? undefined : freeUntil() === undefined ? FREE_SECONDS : countdown();

  createEffect(() => {
    if(mode() !== 'temporary') return;
    const timer = window.setInterval(() => {
      const shown = untrack(code);
      if(shown?.expires && tsNow(true) >= shown.expires) {
        backToFee('QRCode.NoPaid.Toast.Expired');
        return;
      }

      const now = Date.now();
      if(running || now - lastTry < ROTATION_RETRY_MS) return;
      const due = !token || now - tokenTime >= ROTATION_MS || (!!token.expires && tsNow(true) >= token.expires - ROTATION_MARGIN);
      if(!due) return;
      lastTry = now;
      request({temporary: true}, false, true);
    }, 1000);
    onCleanup(() => clearInterval(timer));
  });

  return {
    fee,
    mode,
    left,
    expires: createMemo(() => mode() === 'temporary' ? freeUntil() : undefined),
    visible: () => enabled && fee() > 0,
    pending: () => {
      const current = code();
      return mode() !== 'fee' && (!current || !!current.expires !== (mode() === 'temporary'));
    },
    isExpiring: () => mode() === 'temporary' && isExpiring(left()),
    canDisableTimer: () => !temporaryOnly(),
    urlFor(plainUrl: string) {
      const current = code();
      if(!plainUrl || mode() === 'fee' || !current) return plainUrl;
      return current.url || freeLink(plainUrl, current.token);
    },
    removeFee() {
      codeUntil = undefined;
      managers.appUsersManager.setKeptNoPaidMessagesTokenPermanent(false).catch(() => {});
      batch(() => {
        setMode('temporary');
        setCode(undefined);
        startTimerWait();
      });
      toast('QRCode.NoPaid.Toast.Expires');
      request({temporary: true}, true);
    },
    resetCode() {
      const temporary = mode() === 'temporary';
      if(temporary) startTimerWait();
      toast(temporary ? 'QRCode.NoPaid.Toast.Expires' : 'QRCode.NoPaid.Toast.NewCode');
      request({revoke: true, temporary}, temporary);
    },
    toggleTimer() {
      if(mode() === 'temporary') {
        managers.appUsersManager.setKeptNoPaidMessagesTokenPermanent(true).catch(() => {});
        batch(() => {
          setMode('permanent');
          setFreeUntil(undefined);
          if(token && !token.expires) setCode(token);
        });
        toast('QRCode.NoPaid.Toast.NoTimeLimit');
        request({temporary: false});
        return;
      }

      batch(() => {
        setMode('temporary');
        startTimerWait();
      });
      managers.appUsersManager.setKeptNoPaidMessagesTokenPermanent(false).catch(() => {});
      toast('QRCode.NoPaid.Toast.Expires');
      request({temporary: true}, true);
    },
    restoreFee: () => backToFee('QRCode.NoPaid.Toast.FeeRestored')
  };
}
