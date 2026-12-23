import App from '@config/app';
import deferredPromise from '@helpers/cancellablePromise';
import EventListenerBase from '@helpers/eventListenerBase';
import pause from '@helpers/schedulers/pause';
import {TransportType, DcConfigurator} from '@lib/mtproto/dcConfigurator';
import type HTTP from '@lib/mtproto/transports/http';
import type TcpObfuscated from '@lib/mtproto/transports/tcpObfuscated';
import MTTransport from '@lib/mtproto/transports/transport';

type PingResult = {https: boolean, websocket: boolean};

export class MTTransportController extends EventListenerBase<{
  change: (opened: MTTransportController['opened']) => void,
  transport: (type: TransportType) => void
}> {
  private opened: Map<TransportType, number>;
  private transports: {[k in TransportType]?: MTTransport};
  private pinging: boolean;
  private dcConfigurator: DcConfigurator;

  constructor() {
    super(true);

    this.opened = new Map();

    this.addEventListener('change', (opened) => {
      if(!opened.get('websocket')) {
        this.waitForWebSocket();
      }
    });
  }

  private probes: Set<MTTransport> = new Set();
  private pingPromise: Promise<PingResult>;

  public isOpened(type: TransportType) {
    return this.opened.get(type) > 0;
  }

  public pingTransports() {
    return this.pingPromise ??= this._pingTransports().finally(() => {
      this.pingPromise = undefined;
    });
  }

  public pingTransportsRecent(): Promise<PingResult> {
    if(this.isOpened('websocket')) {
      return Promise.resolve({https: this.isOpened('https'), websocket: true});
    }

    return this.pingTransports();
  }

  private dropProbe(transport: MTTransport) {
    transport.destroy();
    this.probes.delete(transport);
  }

  private async _pingTransports(): Promise<PingResult> {
    const dcConfigurator = this.dcConfigurator ??= new DcConfigurator();
    const timeout = 2000;
    const transports: {[k in TransportType]?: MTTransport} = this.transports = {
      https: dcConfigurator.chooseServer(App.baseDcId, 'client', 'https', false),
      websocket: dcConfigurator.chooseServer(App.baseDcId, 'client', 'websocket', false)
    };
    this.probes.add(transports.https);
    this.probes.add(transports.websocket);

    const httpPromise = deferredPromise<boolean>();
    ((this.transports.https as HTTP)._send(new Uint8Array(), 'no-cors') as any as Promise<any>)
    .then(() => httpPromise.resolve(true), () => httpPromise.resolve(false));
    setTimeout(() => httpPromise.resolve(false), timeout);
    httpPromise.finally(() => this.dropProbe(transports.https));

    const websocketPromise = deferredPromise<boolean>();
    const socket = transports.websocket as TcpObfuscated;
    socket.setAutoReconnect(false);
    socket.connection.addEventListener('close', () => websocketPromise.resolve(false), {once: true});
    socket.connection.addEventListener('open', () => websocketPromise.resolve(true), {once: true});
    setTimeout(() => {
      if(websocketPromise.isFulfilled || websocketPromise.isRejected) {
        return;
      }

      if(socket.connection) {
        socket.connection.close();
      }

      websocketPromise.resolve(false);
    }, timeout);

    const isWebSocketAvailable = await websocketPromise;
    this.dropProbe(transports.websocket);
    const isHttpAvailable = isWebSocketAvailable ? httpPromise.isFulfilled && await httpPromise : await httpPromise;

    const result: PingResult = {
      https: isHttpAvailable || this.isOpened('https'),
      websocket: isWebSocketAvailable || this.isOpened('websocket')
    };

    return result;
  }

  public async waitForWebSocket() {
    if(this.pinging) return;
    this.pinging = true;

    while(true) {
      const {https, websocket} = await this.pingTransports();
      if(https || websocket) {
        this.dispatchEvent('transport', websocket || !https ? 'websocket' : 'https');
      }

      if(websocket) {
        break;
      }

      await pause(10000);
    }

    this.pinging = false;
  }

  /** @param transport the one that opened or closed: a ping's own are not counted, or taking them down would ask for another ping, and that one's for another */
  public setTransportValue(type: TransportType, value: boolean, transport?: MTTransport) {
    if(transport && this.probes.has(transport)) {
      return;
    }

    let length = this.opened.get(type) || 0;
    length += value ? 1 : -1;

    this.opened.set(type, length);
    this.dispatchEvent('change', this.opened);
  }

  public setTransportOpened(type: TransportType, transport?: MTTransport) {
    return this.setTransportValue(type, true, transport);
  }

  public setTransportClosed(type: TransportType, transport?: MTTransport) {
    return this.setTransportValue(type, false, transport);
  }
}

const transportController = new MTTransportController();
export default transportController;
