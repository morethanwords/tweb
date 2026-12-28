import onCanvasRestored from '@helpers/canvas/onCanvasRestored';
import generatePathData from '@helpers/generatePathData';

export type DashedCircleSection = {
  color: CanvasFillStrokeStyles['strokeStyle'],
  length: number,
  lineWidth: number
};
export default class DashedCircle {
  public canvas: HTMLCanvasElement;
  public context: CanvasRenderingContext2D;
  public dpr: number;

  private width: number;
  private height: number;
  private outline: Path2D;
  private gapLength: number;
  private totalLength: number;
  private sections: DashedCircleSection[];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d')!;
    this.dpr = window.devicePixelRatio;
    // * drawn on demand: a lost GPU (a laptop put to sleep) empties it, and it is drawn again as it was
    onCanvasRestored([this.canvas], () => {
      if(this.sections) {
        this.render(this.sections);
      }
    });
  }

  public prepare(options: {
    radius: number,
    /** Makes it a rounded square of the same size */
    cornerRadius?: number,
    gap: number,
    width: number,
    height: number
  }) {
    this.canvas.width = this.width = options.width * this.dpr;
    this.canvas.height = this.height = options.height * this.dpr;

    const radius = options.radius * this.dpr - 0.5;
    const cornerRadius = options.cornerRadius === undefined ? radius : options.cornerRadius * this.dpr - 0.5;
    // * from the middle of the top, clockwise
    this.outline = new Path2D(generatePathData(
      this.width / 2 - radius,
      this.height / 2 - radius,
      radius * 2,
      radius * 2,
      cornerRadius,
      cornerRadius,
      cornerRadius,
      cornerRadius
    ));

    this.gapLength = options.gap * this.dpr;
    this.totalLength = 8 * (radius - cornerRadius) + 2 * Math.PI * cornerRadius;
  }

  public render(sections: DashedCircleSection[]) {
    this.sections = sections;
    this.context.clearRect(0, 0, this.width, this.height);

    const totalSegments = sections.reduce((acc, section) => acc + section.length, 0);
    const segmentLength = this.totalLength / totalSegments;
    this.context.lineCap = 'round';

    let start = this.gapLength / 2;
    for(const section of sections) {
      const length = section.length * segmentLength;
      const dash: number[] = [];
      if(totalSegments > 1) {
        for(let i = 0; i < section.length; ++i) {
          dash.push(segmentLength - this.gapLength, this.gapLength);
        }

        // * the rest of the outline belongs to the other sections
        dash[dash.length - 1] += this.totalLength - length;
      }

      this.context.setLineDash(dash);
      this.context.lineDashOffset = this.totalLength - start;
      this.context.strokeStyle = section.color;
      this.context.lineWidth = section.lineWidth * this.dpr;
      this.context.stroke(this.outline);

      start += length;
    }
  };
}
