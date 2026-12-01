import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {getOverlayRoot} from '@helpers/appWindow';
import confirmationPopup from '@components/confirmationPopup';
import MainCanvas from '@components/mediaEditor/canvas/mainCanvas';
import MediaEditorContext, {createContextValue, EditingMediaState} from '@components/mediaEditor/context';
import {createFinalResult, MediaEditorFinalResult} from '@components/mediaEditor/finalRender/createFinalResult';
import FinishButton from '@components/mediaEditor/finishButton';
import '@components/mediaEditor/mediaEditor.scss';
import Toolbar from '@components/mediaEditor/toolbar';
import {MediaType} from '@components/mediaEditor/types';
import {delay} from '@components/mediaEditor/utils';
import createFocusTrap, {FocusTrap} from '@helpers/dom/focusTrap';
import Modes from '@config/modes';
import overlayCounter from '@helpers/overlayCounter';
import {doubleRaf} from '@helpers/schedulers';
import {withCurrentOwner} from '@helpers/solid/withCurrentOwner';
import I18n, {i18n} from '@lib/langPack';
import {AppManagers} from '@lib/managers';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {createEffect, onCleanup, onMount} from 'solid-js';
import {render} from 'solid-js/web';
import {trackOpenMediaEditor} from '@components/mediaEditor/openEditors';


export type MediaEditorProps = {
  onClose: (hasGif: boolean) => void;
  managers: AppManagers;
  onEditFinish: (result: MediaEditorFinalResult) => void;
  onCanvasReady: (canvas: HTMLCanvasElement) => Promise<void>;
  onImageRendered: () => void;
  mediaSrc: string;
  mediaType: MediaType;
  getMediaBlob: () => Promise<Blob | null>;
  editingMediaState?: EditingMediaState;
  isEditingForAvatar?: boolean;
  isEditingForumAvatar?: boolean;
  canFinishWithoutChanges?: boolean;
  isVideoAvatarMode?: boolean;
  canImageResultInGIF?: boolean;
  dontCreatePreview?: boolean;
  initialTab?: string;
  // Output encoding for a still-image result. Caller-controlled so the editor
  // isn't locked to one format/quality (e.g. newMedia compresses heavy photos,
  // avatars stay near-lossless). Defaults to JPEG at the browser's default quality.
  imageType?: 'image/jpeg' | 'image/png';
  imageQuality?: number;
};

export function MediaEditor(props: MediaEditorProps) {
  const contextValue = createContextValue(props);

  const {editorState, canFinish} = contextValue;

  let overlay: HTMLDivElement;
  let focusTrap: FocusTrap;
  let isClosing = false;
  // * also closed from outside (an account switch: `closeAllMediaEditors`)
  let isDestroyed = false;
  // * what was waited for is for nobody: the editor is going, or gone
  const isLeaving = () => isClosing || isDestroyed;

  let isOverlayCounterCleaned = false;

  function cleanupOverlayCounter() {
    if(isOverlayCounterCleaned) return;

    overlayCounter.isDarkOverlayActive = false;
    isOverlayCounterCleaned = true;
  }

  onMount(() => {
    const ownerDocument = overlay.ownerDocument;
    const previouslyFocused = ownerDocument.activeElement as HTMLElement;
    focusTrap = createFocusTrap(overlay);

    void (async() => {
      overlay.classList.add('media-editor__overlay--hidden');
      overlay.setAttribute('aria-hidden', 'true');
      await doubleRaf();
      if(!Modes.a11y) overlay.focus();

      if(isLeaving()) return;

      overlay.classList.remove('media-editor__overlay--hidden');
      overlay.removeAttribute('aria-hidden');
      const closeButton = overlay.querySelector<HTMLButtonElement>('.media-editor__topbar > button:not([disabled])');
      focusTrap.activate(previouslyFocused, closeButton);
    })();

    const navigationItem: NavigationItem = {
      type: 'popup',
      noBlurOnPop: Modes.a11y,
      onPop: () => handleClose()
    };
    appNavigationController.pushItem(navigationItem);
    overlayCounter.isDarkOverlayActive = true;

    onCleanup(() => {
      isDestroyed = true;
      focusTrap.deactivate();
      cleanupOverlayCounter();
      appNavigationController.removeItem(navigationItem);
    });
  });

  createEffect(() => {
    if(!editorState.imageCanvas) return;

    (async() =>{
      await props.onCanvasReady(editorState.imageCanvas);
      editorState.isReady = true;
    })();
  });

  createEffect(() => {
    if(!editorState.renderingPayload) return;
    props.onImageRendered();
  });

  async function performClose(hasGif = false) {
    // * the overlay only fades out and still takes presses meanwhile: a second one closes nothing again
    if(isClosing) return;
    isClosing = true;
    focusTrap?.deactivate();
    overlay.classList.add('media-editor__overlay--hidden');
    overlay.setAttribute('aria-hidden', 'true');
    await delay(200);
    props.onClose(hasGif);
  }

  function handleClose(finished = false, hasGif = false) {
    if(isClosing) return;
    if(finished || !canFinish()) {
      performClose(hasGif);
      return;
    }

    confirmationPopup({
      title: i18n('MediaEditor.DiscardChanges'),
      description: i18n('MediaEditor.DiscardWarning'),
      button: {
        text: i18n('Discard')
      }
    }).then(() => performClose(), () => {});

    return false;
  }

  let isFinishing = false;

  return (
    <MediaEditorContext.Provider value={contextValue}>
      <div
        ref={overlay}
        class="media-editor__overlay night"
        role="dialog"
        aria-modal="true"
        aria-busy={!editorState.isReady}
        aria-label={I18n.format('Edit', true)}
        tabindex={Modes.a11y ? -1 : undefined}
      >
        <div class="media-editor__container">
          {(() => {
            // Need to be inside context
            const handleFinish = withCurrentOwner(async() => {
              // * once the result is handed over, a press of Done while the editor fades out makes no second one
              if(isFinishing || isClosing) return;
              isFinishing = true;

              const result = await createFinalResult()
              .catch((error) => {
                isFinishing = false;
                throw error;
              });
              // * closed while it was being made - Discard, Close, or from outside: nobody is left to take it, and what
              // * the user threw away is not handed over
              if(isLeaving()) {
                // * what it made is let go: the preview flying over the screens, a video still encoding
                result.animatedPreview?.remove();
                result.cancel?.();
                return;
              }

              cleanupOverlayCounter();
              props.onEditFinish(result);
              handleClose(true, result.isVideo);
            });

            return (
              <>
                <MainCanvas />
                <Toolbar onClose={handleClose} onFinish={handleFinish} />
                <FinishButton onClick={handleFinish} />
              </>
            );
          })()}
        </div>
      </div>
    </MediaEditorContext.Provider>
  );
}

export function openMediaEditor(props: MediaEditorProps, HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider) {
  const overlayRoot = getOverlayRoot();
  const element = overlayRoot.ownerDocument.createElement('div');
  overlayRoot.append(element);

  const dispose = render(() => (
    <HotReloadGuardProvider>
      <MediaEditor {...props} onClose={onClose} />
    </HotReloadGuardProvider>
  ), element);

  const stopTracking = trackOpenMediaEditor(() => onClose(false));

  function onClose(hasGif: boolean) {
    stopTracking();
    props.onClose(hasGif);
    dispose();
    element.remove();
  }
}
