import blurActiveElement from '@helpers/dom/blurActiveElement';
import loadFonts from '@helpers/dom/loadFonts';
import {doubleRaf} from '@helpers/schedulers';
import isNativeVoiceRecorderSupported from '@helpers/voiceRecorder/isNativeSupported';
import rootScope from '@lib/rootScope';

import {onStartImportFailed} from '@/pages/deactivatedScreen';

let bootstrapped = false;

/**
 * Procedural replacement for the legacy `pageIm` `Page` instance.
 *
 * Marks the user as signed-in, shows the `#page-chats` container, kicks off
 * `appDialogsManager`, and tears down the `<AuthCardsHost>` it came from (`disposeAuthFlow`, handed over by the
 * sign-in: a start already signed in has none, and does not load the sign-in screens' code for it).
 *
 * Idempotent — calling it twice (e.g. once from inside the auth flow on success,
 * once from `src/index.ts` on a directly-signed-in boot) is a no-op the second
 * time.
 */
export async function bootstrapIm(disposeAuthFlow?: (delay: number) => void): Promise<void> {
  if(bootstrapped) return;
  bootstrapped = true;

  await rootScope.managers.appStateManager.pushToState('authState', {_: 'authStateSignedIn'});

  const pageChatsEl = document.getElementById('page-chats');
  if(pageChatsEl) pageChatsEl.style.display = '';

  blurActiveElement();

  // Skip the opus-recorder fallback chunk entirely on browsers that have the
  // WebCodecs-based native path. Saves ~80 KB of WASM-shipping JS on every
  // sign-in for ~94% of users (May 2026 baseline).
  const recorderImport: Promise<{default: unknown} | null> = isNativeVoiceRecorderSupported() ?
    Promise.resolve(null) :
    import('@vendor/recorder.min.js' as any);

  const [appDialogsManager, recorder] = await Promise.all([
    importAppTopLevel(),
    recorderImport,
    loadFonts(),
    'requestVideoFrameCallback' in HTMLVideoElement.prototype ?
      Promise.resolve() :
      import('@helpers/dom/requestVideoFrameCallbackPolyfill')
  ]).catch(onStartImportFailed);

  if(recorder) {
    (window as any).Recorder = recorder.default;
  }
  appDialogsManager.start();
  // start() toggles body.is-left-column-shown synchronously
  // (appImManager.selectTab(CHATLIST)). The .main-column transform/opacity
  // transition in _chats.scss is gated by :not(.has-auth-pages) so the bar
  // doesn't slide in from its off-screen handheld state. The two class
  // changes (add is-left-column-shown, remove has-auth-pages) would
  // otherwise batch into a single style commit and the gate would have no
  // effect — yield a frame so the committed state still has has-auth-pages
  // and the transform/opacity jump is instant.
  await doubleRaf();
  document.body.classList.remove('has-auth-pages');

  // Tear down the auth UI 1s after IM appears — same delay the legacy
  // `pageIm.onFirstMount` used so the cross-fade looks right.
  disposeAuthFlow?.(1000);
}

let topLevel: Promise<typeof import('@lib/appDialogsManager')['default']>;
let topLevelFailed = false;

/**
 * The app's top level, and what <SolidJSHotReloadGuardProvider> hands down of it registered (src/index.ts lets the
 * provider fill it so before the app is up). Once, every caller waiting for the same load - and again after one that
 * failed. Never two graphs at once: two that enter the app's import cycle together race for its evaluation order (a
 * class can then be evaluated before the one it extends). So one graph (pages/appTopLevel), fetched at once - and
 * after a failure, which that graph keeps, its two parts one after the other
 */
export function importAppTopLevel() {
  return topLevel ??= (async() => {
    if(!topLevelFailed) {
      return (await import('@/pages/appTopLevel')).default;
    }

    const {default: appDialogsManager} = await import('@lib/appDialogsManager');
    await import('@lib/solidjs/hotReloadGuardValue');
    return appDialogsManager;
  })().catch((err) => {
    topLevel = undefined;
    topLevelFailed = true;
    throw err;
  });
}

export default bootstrapIm;
