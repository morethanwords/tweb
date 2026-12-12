import {Middleware} from '@helpers/middleware';
import {PeerColor, User} from '@layer';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import wrapEmojiPattern from '@components/wrappers/emojiPattern';
import wrapSticker from '@components/wrappers/sticker';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';

const TDESKTOP_PATTERN_SIZES = [12, 16, 20];
const TDESKTOP_PATTERN: [xFromRight: number, y: number, sizeIndex: number, alpha: number][] = [
  [28, 4, 2, .32],
  [51, 15, 1, .32],
  [64, -2, 0, .28],
  [87, 11, 1, .24],
  [125, -2, 2, .16],
  [28, 31, 1, .24],
  [72, 33, 2, .2],
  [46, 52, 1, .24],
  [24, 55, 2, .18]
];

export const PEER_COLOR_PATTERN_CANVAS_WIDTH = 130;
export const PEER_COLOR_PATTERN_CANVAS_HEIGHT = 76;
export const PEER_COLOR_PATTERN_EMOJI_SIZE = 24; // source raster >= the largest draw size (20)
export const PEER_COLOR_PATTERN_POSITIONS: [x: number, y: number, size: number, alpha: number][] =
  TDESKTOP_PATTERN.map(([xFromRight, y, sizeIndex, alpha]): [number, number, number, number] =>
    [PEER_COLOR_PATTERN_CANVAS_WIDTH - xFromRight, y, TDESKTOP_PATTERN_SIZES[sizeIndex], alpha]);
const PEER_COLOR_PATTERN_POSITIONS_RTL = PEER_COLOR_PATTERN_POSITIONS.map(([x, y, size, alpha]): [number, number, number, number] =>
  [PEER_COLOR_PATTERN_CANVAS_WIDTH - x - size, y, size, alpha]);

const masks: Map<string, string> = new Map();

export type WrapPeerColorPatternOptions = {
  peerId: PeerId,
  container: HTMLElement,
  middleware?: Middleware,
  withCollectible?: boolean
};

export default function wrapPeerColorPattern(options: WrapPeerColorPatternOptions) {
  const {peerId, container, middleware} = options;
  const peer = apiManagerProxy.getPeer(peerId);
  const color = (peer as User.user)?.color as PeerColor.peerColor | PeerColor.peerColorCollectible;
  const docId = color?.background_emoji_id;
  if(docId) {
    const appendPattern = (mask: string, maskRTL?: string) => {
      const div = document.createElement('div');
      div.classList.add('quote-like-pattern');
      div.style.width = `${PEER_COLOR_PATTERN_CANVAS_WIDTH}px`;
      div.style.height = `${PEER_COLOR_PATTERN_CANVAS_HEIGHT}px`;
      div.style.setProperty('--pattern-mask', `url(${mask})`);
      if(maskRTL) div.style.setProperty('--pattern-mask-rtl', `url(${maskRTL})`);
      container.prepend(div);
    };

    // * the mirrored mask only once the layout is RTL; a box drawn before a switch keeps the other
    const getMask = (rtl: boolean) => {
      const key = `${docId}-${window.devicePixelRatio}${rtl ? '-rtl' : ''}`;
      const mask = masks.get(key);
      if(mask) return mask;
      return wrapEmojiPattern({
        docId,
        middleware,
        positions: rtl ? PEER_COLOR_PATTERN_POSITIONS_RTL : PEER_COLOR_PATTERN_POSITIONS,
        canvasWidth: PEER_COLOR_PATTERN_CANVAS_WIDTH,
        canvasHeight: PEER_COLOR_PATTERN_CANVAS_HEIGHT,
        emojiSize: PEER_COLOR_PATTERN_EMOJI_SIZE
      }).then((canvas) => {
        if(!canvas) return;
        const mask = canvas.toDataURL();
        masks.set(key, mask);
        return mask;
      });
    };

    const onMasks = ([mask, maskRTL]: (string | false | void)[]) => {
      if(!mask || (middleware && !middleware())) return;
      appendPattern(mask, maskRTL || undefined);
    };

    const pending = [getMask(false), isDocumentRTL() && getMask(true)];
    if(pending.some((mask) => mask instanceof Promise)) Promise.all(pending).then(onMasks);
    else onMasks(pending as string[]);
  }

  if(options.withCollectible && color?._ === 'peerColorCollectible') {
    const div = document.createElement('div');
    div.classList.add('reply-collectible');
    container.classList.add('has-collectible');
    container.appendChild(div);

    rootScope.managers.appEmojiManager.getCustomEmojiDocument(color.gift_emoji_id).then((doc) => {
      if(middleware && !middleware()) return;
      if(!doc) return;

      return wrapSticker({
        doc,
        div,
        middleware,
        width: 24,
        height: 24
      });
    });
  }
}
