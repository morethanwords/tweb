import type {BubbleContext} from '@components/chat/bubbles';
import type {MessageMedia, Document} from '@layer';
import type {MyDocument} from '@lib/appManagers/appDocsManager';
import type ChatBubbles from '@components/chat/bubbles';
import {makeMediaSize} from '@helpers/mediaSize';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import wrapSticker from '@components/wrappers/sticker';
import lottieLoader from '@lib/lottie/lottieLoader';
import noop from '@helpers/noop';

export default function wrapDice(context: BubbleContext) {
  const {emoticon, value} = context.messageMedia as MessageMedia.messageMediaDice;
  context.bubble.dataset.dice = emoticon;

  const attachmentDiv = context.attachmentDiv;
  if(!attachmentDiv) return;

  const isSlot = emoticon === '🎰';
  const stickerSet = context.bubbles.managers.appStickersManager.getStickerSetByDice(emoticon);
  const getDocument = (index: number) => stickerSet.then((set) => {
    if(!set) throw new Error('Sticker set not found');
    return set.documents[index] as MyDocument;
  });

  const size = makeMediaSize(512, 512);
  const boxSize = makeMediaSize(180, 180);
  const unknown = !value;
  const play = unknown || context.isInUnread;
  const commonOptions: Omit<Parameters<ChatBubbles['wrapSticker']>[1], 'doc' | 'container'> = {
    size,
    boxSize,
    initFrame: play ? undefined : Infinity,
    // * a settled dice renders its final frame directly, so showing the silhouette while that
    // * frame fades in would make the loading state appear after the result is already ready
    noFadeIn: play ? undefined : true,
    ...(isSlot ? {
      loop: false,
      play: false,
      manual: play
    } : {
      loop: unknown,
      play: play,
      manual: unknown
    }),
    width: boxSize.width,
    height: boxSize.height
  };

  if(isSlot) {
    const winValue = 64;
    const backgroundIndex = 0;
    const backgroundWinIndex = 1;
    const handleIndex = 2;
    const spinningIndexes = [8, 14, 20];
    const playFirstIndexes = [handleIndex, ...spinningIndexes];
    const getSlots = (value: number): [number, number, number] => {
      if(value === winValue) {
        return [3, 9, 15];
      }

      const map = [1, 2, 3, 0];
      return [
        4 + map[(value - 1) & 3],
        10 + map[((value - 1) >> 2) & 3],
        16 + map[((value - 1) >> 4) & 3]
      ];
    };
    const isSlotOption = (value: number) => value > 2 && !playFirstIndexes.includes(value);

    const promises = [
      value === winValue && !play ? backgroundWinIndex : backgroundIndex,
      handleIndex,
      ...(play ? spinningIndexes : []),
      ...(play ? [] : getSlots(value))
    ].map((index) => ({
      index,
      promise: getDocument(index)
    }));

    const wrapPart = (index: number, promise: Promise<Document>) => {
      const div = document.createElement('div');
      div.classList.add('bubble-slot-part');

      const shouldHide = (isSlotOption(index) || index === backgroundWinIndex) && play;

      const playerPromise = Promise.resolve(context.bubbles.wrapSticker(context, {
        ...commonOptions,
        doc: promise as Promise<MyDocument>,
        container: div,
        noFadeIn: shouldHide || commonOptions.noFadeIn
      })).then((res) => res?.render as Promise<LottiePlayer> | undefined);

      if(isSlotOption(index) || spinningIndexes.includes(index)) {
        attachmentDiv.insertBefore(div, attachmentDiv.lastElementChild);
      } else {
        attachmentDiv.append(div);
      }

      if(shouldHide) {
        div.classList.add('hide');
      }

      return {index, div, playerPromise};
    };

    const parts = promises.map(({index, promise}) => {
      return wrapPart(index, promise);
    });

    attachmentDiv.style.width = context.bubbleContainer.style.minWidth;
    attachmentDiv.style.height = context.bubbleContainer.style.minHeight;

    if(!play) {
      return;
    }

    const getPartReady = async(part: typeof parts[number]) => {
      const player = await part.playerPromise;
      if(!player) return;
      await lottieLoader.waitForFirstFrame(player);
      return {...part, player};
    };

    const partsReadyPromises = parts.map(getPartReady);
    const readyPromise = Promise.all(partsReadyPromises);
    readyPromise.then((parts) => {
      if(parts.some((part) => !part)) return;
      const readyParts = parts.filter((part): part is NonNullable<typeof part> => !!part);
      readyParts
      .filter(({index}) => playFirstIndexes.includes(index))
      .forEach(({index, div, player}) => {
        if(spinningIndexes.includes(index)) {
          player.loop = true; // * wait until all spinning parts are ready
        }

        player.play();
      });
    });

    context.releaseDice = (value) => {
      context.releaseDice = undefined;

      const newPartsReadyPromises = [...getSlots(value), backgroundWinIndex]
      .map((index) => getPartReady(wrapPart(index, getDocument(index))));
      const readyPromise = Promise.all([...partsReadyPromises, ...newPartsReadyPromises]);
      readyPromise.then((parts) => {
        if(parts.some((part) => !part)) return;
        const readyParts = parts.filter((part): part is NonNullable<typeof part> => !!part);
        const slotsParts = readyParts.filter(({index}) => isSlotOption(index));
        const spinningParts = readyParts.filter(({index}) => spinningIndexes.includes(index));
        const replaceBackground = () => {
          const backgroundPart = readyParts.find(({index}) => index === backgroundIndex);
          const backgroundWinPart = readyParts.find(({index}) => index === backgroundWinIndex);
          if(!backgroundPart || !backgroundWinPart) return;
          backgroundPart.div.replaceWith(backgroundWinPart.div);
          backgroundWinPart.div.classList.remove('hide');
          backgroundWinPart.player.play();
        };
        let left = 3;
        spinningParts.forEach(({player, div}, lookForIndex) => {
          player.playToFrame({
            frame: player.maxFrame,
            callback: () => {
              div.classList.add('hide');
              const slotPart = slotsParts[lookForIndex];
              if(value === winValue) {
                const onFrame = (frameNo: number) => {
                  if(frameNo >= 90 && !--left) {
                    replaceBackground();
                    slotPart.player.removeEventListener('enterFrame', onFrame);
                  }
                };
                slotPart.player.addEventListener('enterFrame', onFrame);
              }
              slotPart.div.classList.remove('hide');
              slotPart.player.play();
            }
          });
        });
      });
    };

    if(!unknown) {
      context.releaseDice(value);
    }

    return;
  }

  const result = context.bubbles.wrapSticker(context, {
    ...commonOptions,
    doc: getDocument(value),
    container: attachmentDiv
  });

  if(unknown) {
    const loopedPlayerPromise = Promise.resolve(result).then((res) => {
      return res?.render as Promise<LottiePlayer> | undefined;
    });

    context.releaseDice = async(value, onSettled) => {
      context.releaseDice = undefined;

      const player = await getDocument(value).then((doc) => {
        attachmentDiv.dataset.docId = doc.id + '';
        return wrapSticker({
          doc,
          div: document.createElement('div'),
          middleware: context.middleware,
          group: 'none', // * played by hand: paused in a tab left meanwhile, it would never get to its last frame
          play: false,
          loop: false,
          withThumb: false,
          needFadeIn: false
        });
      }).then(({render}) => render as Promise<LottiePlayer>)
      .then((player) => lottieLoader.waitForFirstFrame(player).then(() => player))
      .catch(noop);
      if(!context.middleware()) return;
      if(!player) { // * the result failed to load - keep rolling rather than swapping in a dead canvas
        onSettled?.();
        return;
      }

      const loopedPlayer = await loopedPlayerPromise.catch(noop);
      if(!context.middleware()) return;

      // * the roll's last frame is only known once its own load ack lands, and the server
      // * can answer sooner than that - playing to an undefined frame would leave the
      // * bubble stuck on the roll, because the enterFrame callback never matches
      if(loopedPlayer) {
        await lottieLoader.waitForFirstFrame(loopedPlayer).catch(noop);
        if(!context.middleware()) return;
      }

      const showResult = () => {
        const rolling = loopedPlayer?.canvas[0];
        if(rolling?.parentNode) rolling.replaceWith(player.canvas[0]);
        else attachmentDiv.append(player.canvas[0]);
        if(onSettled) player.playToFrame({frame: player.maxFrame, callback: onSettled});
        else player.play();
      };

      if(!loopedPlayer || loopedPlayer.maxFrame === undefined) { // * the roll never loaded - cut straight to the result
        showResult();
        return;
      }

      loopedPlayer.playToFrame({
        frame: loopedPlayer.maxFrame,
        callback: showResult
      });
    };
  }
}
