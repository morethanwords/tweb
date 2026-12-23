import {GemView, Appearance} from '@components/wallet/visual/gem/stage';
import {clock} from '@components/wallet/visual/clock';
import {pixelRatio} from '@components/wallet/visual/dom';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import {Vec2} from '@components/wallet/visual/math';
import {TransferRow, TransferRowCallbacks, TransferRowElements} from '@components/wallet/visual/flow/transferRow';
import {
  FLY_CANVAS,
  GEM_INK,
  PENDING_GEM,
  ROW_DELAY,
  ROW_HEIGHT,
  ROW_SPIN,
  toss,
  TRAVEL
} from '@components/wallet/visual/flow/timing';

export interface Flight {
  launch: number,
  from: Vec2,
  fromWidth: number,
  fromSpin: number,
  row: TransferRow,
  landed: boolean
}

export interface SendLaunch {
  gem: GemView,
  from: Vec2,
  width: number,
  spin: number
}

export interface SendFlowOptions {
  list: HTMLElement,
  parent?: HTMLElement,
  onLand?: (row: TransferRow, now: number) => void
}

export class SendFlow {
  public flights: Flight[];
  public rows: TransferRow[];
  public flyCanvas: HTMLCanvasElement;
  public fly: GemView;
  private list: HTMLElement;
  private onLand: (row: TransferRow, now: number) => void;

  constructor({list, parent = document.body, onLand}: SendFlowOptions) {
    this.list = list;
    this.onLand = onLand;
    this.flights = [];
    this.rows = [];
    this.flyCanvas = document.createElement('canvas');
    this.flyCanvas.setAttribute('aria-hidden', 'true');
    this.flyCanvas.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:100;display:none';
    this.fly = new GemView(this.flyCanvas, {appearance: Appearance.blue, swayScale: 1.6, lightBackground: true});
    this.fly.setSize(FLY_CANVAS, pixelRatio());
    Object.assign(this.flyCanvas.style, {width: `${FLY_CANVAS}px`, height: `${FLY_CANVAS}px`});
    parent.append(this.flyCanvas);
  }

  public launch({gem, from, width, spin}: SendLaunch, now = clock.now()): Flight {
    const flight: Flight = {launch: now, from, fromWidth: width, fromSpin: spin, row: null, landed: false};
    this.fly.adopt(gem);
    this.fly.style.rotationSpeed = spin;
    this.fly.style.widthPoints = width;
    this.fly.bursts = [];
    this.flyCanvas.style.display = 'block';
    this.flights.push(flight);
    return flight;
  }

  public addRow(flight: Flight, elements: TransferRowElements, callbacks?: TransferRowCallbacks): TransferRow {
    const row = new TransferRow(elements, flight.launch + ROW_DELAY, callbacks);
    flight.row = row;
    this.rows.push(row);
    return row;
  }

  public frame(now: number) {
    // Move the rows before measuring the flying gems' targets so each gem aims at its row's position in this frame.
    for(const row of this.rows) row.frame(now);
    for(const flight of this.flights) this.flightFrame(flight, now);
    this.flights = this.flights.filter((f) => !f.landed);
    if(!this.flights.length) this.flyCanvas.style.display = 'none';
    this.rows = this.rows.filter((row) => !row.finished);
  }

  public get active(): boolean {
    return this.flights.length > 0 || this.rows.length > 0;
  }

  private flightFrame(flight: Flight, now: number) {
    const t = Math.min(1, Math.max(0, (now - flight.launch) / TRAVEL));
    let slot: Vec2, slotWidth = PENDING_GEM * GEM_INK;
    if(flight.row) {
      const r = flight.row.gemCanvas.getBoundingClientRect();
      slot = [r.left + r.width / 2, r.top + r.height / 2];
      slotWidth *= r.width / FLY_CANVAS;
    } else {
      const r = this.list.getBoundingClientRect();
      const inset = 8 + 12 + PENDING_GEM / 2;
      slot = [isDocumentRTL(this.list.ownerDocument) ? r.left + inset : r.right - inset, r.top + 8 + ROW_HEIGHT / 2];
    }
    const p = toss(flight.from, slot, 44, t);
    const width = (flight.fromWidth + (slotWidth - flight.fromWidth) * t) * (1 + 0.28 * Math.sin(Math.PI * Math.min(1, t / 0.75)));
    this.fly.style.widthPoints = width;
    this.fly.style.rotationSpeed = flight.fromSpin + (ROW_SPIN - flight.fromSpin) * Math.min(1, t / 0.6);
    this.flyCanvas.style.transform = `translate(${p[0] - FLY_CANVAS / 2}px, ${p[1] - FLY_CANVAS / 2}px)`;
    this.fly.render(now);
    if(t >= 1 && flight.row) this.land(flight, now);
  }

  private land(flight: Flight, now: number) {
    flight.landed = true;
    flight.row.land(this.fly, now);
    this.onLand?.(flight.row, now);
  }

  public destroy() {
    for(const row of this.rows) row.destroy();
    this.rows = [];
    this.flights = [];
    this.fly.destroy();
    this.flyCanvas.remove();
  }
}
