export type LethargyConfig = {
  stability?: number;
  sensitivity?: number;
  tolerance?: number;
  delay?: number;
};

export class Lethargy {
  private stability: number;

  private sensitivity: number;

  private tolerance: number;

  private delay: number;

  private lastUpDeltas: Array<number>;

  private lastDownDeltas: Array<number>;

  private deltasTimestamp: Array<number>;

  constructor({
    stability = 8,
    sensitivity = 100,
    tolerance = 1.1,
    delay = 150
  }: LethargyConfig = {}) {
    this.stability = stability;
    this.sensitivity = sensitivity;
    this.tolerance = tolerance;
    this.delay = delay;
    this.lastUpDeltas = new Array(this.stability * 2).fill(0);
    this.lastDownDeltas = new Array(this.stability * 2).fill(0);
    this.deltasTimestamp = new Array(this.stability * 2).fill(0);
  }

  check(e: any) {
    let lastDelta;
    e = e.originalEvent || e;
    if(e.wheelDelta !== undefined) {
      lastDelta = e.wheelDelta;
    } else if(e.deltaY !== undefined) {
      lastDelta = e.deltaY * -40;
    } else if(e.detail !== undefined || e.detail === 0) {
      lastDelta = e.detail * -40;
    }
    this.deltasTimestamp.push(Date.now());
    this.deltasTimestamp.shift();
    if(lastDelta > 0) {
      this.lastUpDeltas.push(lastDelta);
      this.lastUpDeltas.shift();
      return this.isInertia(1);
    } else {
      this.lastDownDeltas.push(lastDelta);
      this.lastDownDeltas.shift();
      return this.isInertia(-1);
    }
  }

  isInertia(direction: number) {
    const lastDeltas = direction === -1 ? this.lastDownDeltas : this.lastUpDeltas;
    if(lastDeltas[0] === undefined) return direction;
    if(
      this.deltasTimestamp[this.stability * 2 - 2] + this.delay > Date.now() &&
      lastDeltas[0] === lastDeltas[this.stability * 2 - 1]
    ) {
      return false;
    }
    const lastDeltasOld = lastDeltas.slice(0, this.stability);
    const lastDeltasNew = lastDeltas.slice(this.stability, this.stability * 2);
    const oldSum = lastDeltasOld.reduce((t, s) => t + s);
    const newSum = lastDeltasNew.reduce((t, s) => t + s);
    const oldAverage = oldSum / lastDeltasOld.length;
    const newAverage = newSum / lastDeltasNew.length;
    return Math.abs(oldAverage) < Math.abs(newAverage * this.tolerance) &&
      this.sensitivity < Math.abs(newAverage);
  }
}
