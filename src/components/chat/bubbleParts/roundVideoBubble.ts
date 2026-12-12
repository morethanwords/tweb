import {animateValue, simpleEasing} from '@helpers/animateValue';
import createElementFromMarkup from '@helpers/createElementFromMarkup';
import anchorCallback from '@helpers/dom/anchorCallback';
import {lerp} from '@helpers/lerp';
import {doubleRaf} from '@helpers/schedulers';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import {Message} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import appMediaPlaybackController, {MediaSearchContext} from '@components/appMediaPlaybackController';
import Icon from '@components/icon';
import Button from '@components/button';
import Modes from '@config/modes';
import liteMode from '@helpers/liteMode';
import {hideToast, toastNew} from '@components/toast';
import wrapDocument from '@components/wrappers/document';
import {SpinnerElement} from '@components/spinner';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getBubbleBackground} from '@components/chat/bubbleShape';
import {onMediaSpoilerClick} from '@components/wrappers/mediaSpoiler';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';
import changeBubble from '@components/chat/changeBubble';
import type {Middleware} from '@helpers/middleware';


type WrapRoundVideoBubbleOptions = {
  bubble: HTMLElement;
  message: Message.message;
  globalMediaDeferred: Promise<HTMLMediaElement>;
  searchContext?: MediaSearchContext;
};

const ANIMATION_TIME = 180;

export function wrapRoundVideoBubble({
  bubble,
  message,
  globalMediaDeferred,
  searchContext
}: WrapRoundVideoBubbleOptions) {
  const content = bubble.querySelector('.bubble-content') as HTMLElement;

  const hasBesideButton = !!bubble.querySelector('.bubble-beside-button');
  const transcribe = Button('bubble-beside-button bubble-beside-button--transcribe with-hover', {
    noRipple: true,
    ariaLabel: 'AccDescr.TranscribeAudio',
    asDiv: !Modes.a11y
  });
  hasBesideButton && transcribe.classList.add('bubble-beside-button--lifted');
  transcribe.append(Icon('transcribe'));
  content.append(transcribe);

  const closeButton = Button('audio-to-text-button', {noRipple: true, ariaLabel: 'AccDescr.ToggleTranscription', asDiv: !Modes.a11y});
  closeButton.setAttribute('aria-expanded', 'true');
  closeButton.append(Icon('up'));
  const moveFocus = (from: HTMLElement, to: HTMLElement) => {
    if(Modes.a11y && from.contains(from.ownerDocument.activeElement)) to.focus();
  };
  bubble.classList.add('with-beside-button');

  const mediaContainer = bubble.querySelector('.attachment.media-container') as HTMLElement;
  const audioMessageContainer = document.createElement('div');
  audioMessageContainer.append(createElementFromMarkup(`<span class="clearfix"></span>`))
  audioMessageContainer.classList.add('message');
  audioMessageContainer.style.display = 'none';

  content.append(audioMessageContainer);

  const videoSentTime = content.querySelector('.time') as HTMLElement;
  const audioSentTime = videoSentTime.cloneNode(true) as HTMLElement;
  audioSentTime.classList.remove('is-floating');

  const bubbleVideoClassNames = ['round', 'just-media'];
  const bubbleAudioClassNames = ['can-have-tail', 'voice-message'];
  const selectorsToHideWhenCollapsed = ['.bubble-name-chip-container', '.reply', '.bubble-name-forwarded'];

  const getBubblesContainer = () => bubble.closest('.bubbles');

  let hasAddedTranscription = false;
  let isTranscribeDisabled = false;
  let isMorphing = false;
  let collapseAfterMorph = false;
  // * the row turning back into the round is under way: asked again meanwhile (its control), it is the same collapse —
  // * a second one would draw on the canvas the first removes
  let isCollapsing = false;

  let animatedCanvas: HTMLCanvasElement;

  bubble.middlewareHelper.get().onClean(() => {
    collapseAfterMorph = false;
  });

  async function drawCurrentFrame() {
    if(!animatedCanvas) return;

    const currentFrameVideo = mediaContainer.querySelector('.media-video') as HTMLVideoElement;
    const currentFrameCanvas = mediaContainer.querySelector('.video-round-canvas') as HTMLCanvasElement;
    const ctx = animatedCanvas.getContext('2d');

    const globalMedia = await globalMediaDeferred;
    if(!animatedCanvas) return;

    if(appMediaPlaybackController.getPlayingMedia() === globalMedia) {
      ctx.drawImage(currentFrameCanvas, 0, 0, animatedCanvas.width, animatedCanvas.height);
    } else {
      ctx.drawImage(currentFrameVideo, 0, 0, animatedCanvas.width, animatedCanvas.height);
    }
  }

  function insideBubbleContainerCoords() {
    const bcr = getBubblesContainer().getBoundingClientRect();
    return {
      x: (value: number) => value - bcr.left,
      y: (value: number) => value - bcr.top
    }
  }

  function setBubbleForm(isAudio: boolean) {
    bubbleVideoClassNames.forEach((cls) => bubble.classList.toggle(cls, !isAudio));
    bubbleAudioClassNames.forEach((cls) => bubble.classList.toggle(cls, isAudio));
    selectorsToHideWhenCollapsed.forEach((selector) => {
      const element = bubble.querySelector(selector) as HTMLElement;
      if(!element) return;
      if(isAudio) element.style.setProperty('display', 'none', 'important');
      else element.style.removeProperty('display');
    });
  }

  function swapFormInPlace(isAudio: boolean, onDone: () => void) {
    changeBubble(bubble, () => {
      // * read when the change is made, not when it was asked for: a focus moved elsewhere meanwhile is left there
      const hadFocus = Modes.a11y && (isAudio ? transcribe : audioMessageContainer).contains(transcribe.ownerDocument.activeElement);
      setBubbleForm(isAudio);
      mediaContainer.style.display = isAudio ? 'none' : 'block';
      audioMessageContainer.style.display = isAudio ? 'block' : 'none';
      audioMessageContainer.inert = false;
      if(isAudio) {
        transcribe.style.display = 'none';
        videoSentTime.style.display = 'none';
      } else {
        transcribe.style.removeProperty('display');
        videoSentTime.style.removeProperty('display');
      }

      if(hadFocus) (isAudio ? closeButton : transcribe).focus();
    }).catch(noop).finally(onDone);
  }

  async function hideAudio() {
    if(isCollapsing || !getBubblesContainer()) return;
    isCollapsing = true;
    if(!liteMode.isAvailable('motion') || !animatedCanvas) {
      swapFormInPlace(false, () => isCollapsing = false);
      return;
    }

    const coords = insideBubbleContainerCoords();
    const initialThumbBcr = audioMessageContainer.querySelector('.audio-thumb')?.getBoundingClientRect();
    const initialThumbLeft = coords.x(initialThumbBcr.left + initialThumbBcr.width / 2);
    const initialThumbTop = coords.y(initialThumbBcr.top + initialThumbBcr.height / 2);
    const initialThumbSize = initialThumbBcr.width;

    const contentStyle = window.getComputedStyle(content);
    const background = getBubbleBackground(content, contentStyle, content.getBoundingClientRect()).color;

    const initialRadiuses = [
      contentStyle.borderStartStartRadius,
      contentStyle.borderStartEndRadius,
      contentStyle.borderEndEndRadius,
      contentStyle.borderEndStartRadius
    ];

    drawCurrentFrame()

    animatedCanvas.style.left = initialThumbLeft + 'px';
    animatedCanvas.style.top = initialThumbTop + 'px';
    animatedCanvas.style.width = initialThumbSize + 'px';
    animatedCanvas.style.height = initialThumbSize + 'px';
    animatedCanvas.style.borderRadius = '50%';
    getBubblesContainer().append(animatedCanvas);

    transcribe.style.removeProperty('display');
    moveFocus(audioMessageContainer, transcribe);
    if(Modes.a11y) audioMessageContainer.inert = true;

    const initialHeight = content.clientHeight;
    const initialWidth = content.clientWidth;

    content.style.height = initialHeight + 'px';
    content.style.width = initialWidth + 'px';
    content.style.overflow = 'hidden';
    content.style.setProperty('background', background, 'important');

    audioMessageContainer.style.width = audioMessageContainer.clientWidth + 'px';
    audioMessageContainer.style.height = audioMessageContainer.clientHeight + 'px';

    mediaContainer.style.opacity = '0';
    mediaContainer.style.position = 'absolute';
    mediaContainer.style.display = 'block';

    setBubbleForm(false);

    await doubleRaf();

    const targetHeight = mediaContainer.clientHeight;
    const targetWidth = mediaContainer.clientWidth;

    animateValue(
      0,
      1,
      ANIMATION_TIME,
      (progress) => {
        const coords = insideBubbleContainerCoords();
        const targetBcr = content?.getBoundingClientRect();
        const targetLeft = coords.x(targetBcr.left + targetBcr.width / 2);
        const targetTop = coords.y(targetBcr.top + targetBcr.height / 2);
        const targetSize = targetBcr.width;

        animatedCanvas.style.left = lerp(initialThumbLeft, targetLeft, progress) + 'px';
        animatedCanvas.style.top = lerp(initialThumbTop, targetTop, progress) + 'px';
        animatedCanvas.style.width = lerp(initialThumbSize, targetSize, progress) + 'px';
        animatedCanvas.style.height = lerp(initialThumbSize, targetSize, progress) + 'px';

        content.style.height = lerp(initialHeight, targetHeight, progress) + 'px';
        content.style.width = lerp(initialWidth, targetWidth, progress) + 'px';

        const tr = initialRadiuses
        .map((r) => lerp(parseInt(r), targetSize, progress * Math.sqrt(progress)) + 'px')
        .join(' ');

        content.style.setProperty('border-radius', tr);

        audioMessageContainer.style.opacity = lerp(0.5, 0, Math.min(1, progress * 2)) + '';

        drawCurrentFrame();
      },
      {
        easing: simpleEasing,
        onEnd: () => {
          isCollapsing = false;
          animatedCanvas.remove();
          animatedCanvas = undefined;

          audioMessageContainer.style.display = 'none';
          mediaContainer.style.removeProperty('opacity');
          mediaContainer.style.removeProperty('position');
          mediaContainer.style.display = 'block';

          content.style.removeProperty('overflow');
          content.style.removeProperty('background');
          content.style.removeProperty('width');
          content.style.removeProperty('height');
          content.style.removeProperty('max-width');
          content.style.removeProperty('border-radius');

          audioMessageContainer.style.removeProperty('width');
          audioMessageContainer.style.removeProperty('height');
          audioMessageContainer.style.removeProperty('opacity');

          videoSentTime.style.removeProperty('display');
        }
      }
    );
  }

  function endMorph(middleware: Middleware) {
    isMorphing = false;
    if(!middleware()) return;
    if(collapseAfterMorph) {
      collapseAfterMorph = false;
      void hideAudio();
    }
  }

  // * the row turns back into the round — after the morph into the row, when that is still under way: one at a time on
  // * the canvas they share (the row's control takes the focus, and a press, before that morph is done)
  function collapse() {
    if(isMorphing) collapseAfterMorph = true;
    else if(audioMessageContainer.style.display !== 'none') void hideAudio();
  }

  function setOpenerLabel() {
    transcribe.setAttribute('aria-label', I18n.format(hasAddedTranscription ? 'AccDescr.ToggleTranscription' : 'AccDescr.TranscribeAudio', true));
    if(hasAddedTranscription) transcribe.setAttribute('aria-expanded', 'false');
    else transcribe.removeAttribute('aria-expanded');
  }

  async function showAudio() {
    if(!rootScope.getPremium()) {
      toastNew({
        langPackKey: 'AudioAndVideoTranscription.PremiumAlert',
        langPackArguments: [anchorCallback(() => {
          hideToast();
          hotReloadGuard.showPremiumPopup({feature: 'voice_to_text'});
        })]
      });
      return;
    }

    // * the collapse shows the opener before its morph is done: a morph started then would draw on the canvas it removes
    if(isTranscribeDisabled || isCollapsing) return;
    isTranscribeDisabled = true;
    const middleware = bubble.middlewareHelper.get();

    if(!hasAddedTranscription) {
      hasAddedTranscription = true;
      setOpenerLabel();
      const spinner = new SpinnerElement();
      transcribe.append(spinner);
      transcribe.setAttribute('aria-busy', 'true');
      const transcribedText = document.createElement('div');
      transcribedText.classList.add('video-transcribed-text');
      try {
        const transcribeResult = await rootScope.managers.appMessagesManager.transcribeAudio(message, true);
        if(!transcribeResult.text) throw '';
        transcribedText.innerText = transcribeResult.text;
      } catch(err) {
        transcribedText.append(i18n('Chat.Voice.Transribe.Error'));
      }
      audioMessageContainer.append(transcribedText);
      transcribedText.append(audioSentTime);
      transcribedText.append(createElementFromMarkup(`<span class="clearfix"></span>`));

      spinner.remove();
      transcribe.removeAttribute('aria-busy');
    }

    if(!middleware() || !getBubblesContainer()) {
      isTranscribeDisabled = false;
      return;
    }

    if(!liteMode.isAvailable('motion')) {
      isMorphing = true;
      swapFormInPlace(true, () => {
        isTranscribeDisabled = false;
        endMorph(middleware);
      });
      return;
    }

    isMorphing = true;
    const bcr = content.getBoundingClientRect();
    const initialSize = bcr.width;

    const coords = insideBubbleContainerCoords();

    animatedCanvas = document.createElement('canvas');
    animatedCanvas.width = initialSize;
    animatedCanvas.height = initialSize;
    drawCurrentFrame();

    animatedCanvas.style.position = 'absolute';
    animatedCanvas.style.zIndex = '1000';
    animatedCanvas.style.transform = 'translate(-50%, -50%)';
    const initialLeft = coords.x(bcr.left + bcr.width / 2);
    const initialTop = coords.y(bcr.top + bcr.height / 2);
    animatedCanvas.style.left = initialLeft + 'px';
    animatedCanvas.style.top = initialTop + 'px';
    animatedCanvas.style.width = initialSize + 'px';
    animatedCanvas.style.height = initialSize + 'px';
    animatedCanvas.style.borderRadius = '50%';

    getBubblesContainer().append(animatedCanvas);


    const initialHeight = content.clientHeight;
    const initialWidth = content.clientWidth;
    const initialRadius = Math.max(initialHeight, content.clientWidth);

    bubbleVideoClassNames.forEach((cls) => bubble.classList.remove(cls));
    bubbleAudioClassNames.forEach((cls) => bubble.classList.add(cls));

    const computedStyle = window.getComputedStyle(content);
    const targetRadiuses = [
      computedStyle.borderStartStartRadius,
      computedStyle.borderStartEndRadius,
      computedStyle.borderEndEndRadius,
      computedStyle.borderEndStartRadius
    ];
    content.style.height = initialHeight + 'px';
    content.style.width = initialWidth + 'px';
    content.style.setProperty('border-radius', initialRadius + 'px');
    mediaContainer.style.display = 'none';

    const hadFocus = Modes.a11y && transcribe.contains(transcribe.ownerDocument.activeElement);
    transcribe.style.display = 'none';
    videoSentTime.style.display = 'none';

    content.style.overflow = 'hidden';

    const contentWrapper = bubble.querySelector('.bubble-content-wrapper') as HTMLElement;
    contentWrapper.style.position = 'relative';

    audioMessageContainer.style.display = 'block';
    audioMessageContainer.inert = false;
    const measure: HTMLDivElement = createElementFromMarkup(`
      <div style="position: absolute;width:min-content;opacity:0;"></div>
    `);
    measure.append(audioMessageContainer);
    contentWrapper.append(measure);

    await doubleRaf();
    const targetWidth = measure.clientWidth;
    const targetHeight = measure.clientHeight;

    const audioStyle = window.getComputedStyle(audioMessageContainer);
    audioMessageContainer.style.width =
      targetWidth - (+parseFloat(audioStyle.marginLeft) + parseFloat(audioStyle.marginRight)) + 'px';

    const bubbleTail = bubble.querySelector('.bubble-tail') as HTMLElement;

    selectorsToHideWhenCollapsed.forEach((selector) => {
      const elementToHide = bubble.querySelector(selector) as HTMLElement;
      if(elementToHide) elementToHide.style.setProperty('display', 'none', 'important');
    });

    measure.remove();
    content.append(audioMessageContainer);
    const activeElement = transcribe.ownerDocument.activeElement;
    if(hadFocus && (!activeElement || activeElement === transcribe.ownerDocument.body || transcribe.contains(activeElement))) {
      closeButton.focus();
    }

    await doubleRaf();

    contentWrapper.style.removeProperty('position');

    await doubleRaf();

    const bubbleStyle = window.getComputedStyle(bubbleTail);
    const initialTailTransform = bubbleStyle.transform;
    if(initialTailTransform !== 'none') {
      // * the computed transform already holds the tail's mirroring (`scaleX`), so the shift is along the
      // * tail's own axis: into the bubble on either side, in either direction
      bubbleTail.style.transform = `${initialTailTransform} translateX(100%)`;
    } else {
      // * an outgoing tail is mirrored by its shape, and a transform would take its piece of the gradient in: into
      // * the bubble by its margin instead
      bubbleTail.style.marginInlineEnd = bubbleStyle.width;
    }
    bubbleTail.style.transition = '.2s';

    if(true)
      animateValue(
        0,
        1,
        ANIMATION_TIME,
        (progress) => {
          const coords = insideBubbleContainerCoords();
          const targetBcr = audioMessageContainer.querySelector('.audio-thumb')?.getBoundingClientRect();
          const targetLeft = coords.x(targetBcr.left + targetBcr.width / 2);
          const targetTop = coords.y(targetBcr.top + targetBcr.height / 2);
          const targetSize = targetBcr.width;

          animatedCanvas.style.left = lerp(initialLeft, targetLeft, progress) + 'px';
          animatedCanvas.style.top = lerp(initialTop, targetTop, progress) + 'px';
          animatedCanvas.style.width = lerp(initialSize, targetSize, progress) + 'px';
          animatedCanvas.style.height = lerp(initialSize, targetSize, progress) + 'px';

          content.style.height = lerp(initialHeight, targetHeight, progress) + 'px';
          content.style.width = lerp(initialWidth, targetWidth, progress) + 'px';

          const tr = targetRadiuses
          .map((r) => lerp(initialRadius, parseInt(r), Math.min(1, progress * 1)) + 'px')
          .join(' ');

          content.style.setProperty('border-radius', tr);

          drawCurrentFrame();
        },
        {
          easing: simpleEasing,
          onEnd: async() => {
            isTranscribeDisabled = false;

            animatedCanvas.style.opacity = '1';
            animatedCanvas.style.transition = '.2s';

            content.style.removeProperty('overflow');
            bubbleTail?.style.removeProperty('transform');
            bubbleTail?.style.removeProperty('margin-inline-end');

            await doubleRaf();
            animatedCanvas.style.opacity = '0';
            await pause(200);
            animatedCanvas.remove();
            content.style.removeProperty('width');
            content.style.removeProperty('height');
            content.style.removeProperty('border-radius');
            audioMessageContainer.style.removeProperty('width');
            audioMessageContainer.style.removeProperty('height');

            animatedCanvas.style.removeProperty('transition');
            animatedCanvas.style.removeProperty('opacity');

            bubbleTail?.style.removeProperty('transition');
            endMorph(middleware);
          }
        }
      );
  }

  transcribe.addEventListener('click', (event) => {
    const mediaSpoiler = mediaContainer.querySelector<HTMLElement>('.' + MEDIA_SPOILER_CLASS);
    if(mediaSpoiler) {
      onMediaSpoilerClick({mediaSpoiler, event});
      return;
    }

    showAudio();
  });

  closeButton.addEventListener('click', collapse);

  (async() => {
    const globalMedia = await globalMediaDeferred;

    const audioElement = await wrapDocument({
      message: message as any,
      middleware: bubble.middlewareHelper.get(),
      customAudioToTextButton: closeButton,
      shouldWrapAsVoice: true,
      globalMedia,
      searchContext
    });
    audioMessageContainer.append(audioElement);
  })();
}
