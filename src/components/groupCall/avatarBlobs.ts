import {ColorRgb} from '@helpers/color';
import GroupCallBlobs, {RadialBlob} from '@components/groupCall/blobs';

const MACOS_REACH = 55 / 35;
// reaches a little less than macOS, so the loudest wobble stays inside a row only 14 px taller than its avatar
const REACH = MACOS_REACH * 0.91;
const POINTS = 8;
const BLOBS = [
  {alpha: 0.15, minScale: 0.8, maxScale: 0.9},
  {alpha: 0.3, minScale: 0.7, maxScale: 0.8}
];
const PHOTO_SCALE = 0.9;
const PHOTO_PULSE = 0.07;

export default class GroupCallAvatarBlobs extends GroupCallBlobs {
  private readonly avatar: HTMLElement;
  private fills: string[];

  constructor(options: {
    avatar: HTMLElement,
    // Use the avatar radius from its size class because reading the element's geometry would lay out the list.
    radius: number,
    readLevel: () => number | undefined,
    onGone?: () => void
  }) {
    const {avatar, readLevel, onGone} = options;
    const reach = options.radius * REACH;
    super({
      blobs: BLOBS.map(({minScale, maxScale}) => {
        return new RadialBlob(POINTS, minScale / maxScale, reach * maxScale / 1.1, reach * maxScale);
      }),
      size: Math.ceil(reach * BLOBS[0].maxScale * 2) + 2,
      className: 'group-call-participant-blobs',
      readLevel,
      onGone
    });

    this.avatar = avatar;
  }

  public setColor(color: ColorRgb) {
    this.switchColors([color]);
  }

  public destroy() {
    super.destroy();
    this.avatar.style.transform = '';
  }

  protected updateFills([color]: ColorRgb[]) {
    this.fills = BLOBS.map(({alpha}) => `rgba(${color.join()}, ${alpha})`);
  }

  protected paint(enter: number) {
    const {context} = this;
    this.blobs.forEach((blob, i) => {
      context.fillStyle = this.fills[i];
      blob.paint(context, enter);
    });
  }

  protected onFrame(enter: number) {
    const shrink = (1 - PHOTO_SCALE - PHOTO_PULSE * this.level) * Math.min(1, enter);
    this.avatar.style.transform = shrink > 0 ? `scale(${1 - shrink})` : '';
  }
}
