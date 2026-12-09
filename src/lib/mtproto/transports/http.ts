import type {DcId, TrueDcId} from '@types';
import pause from '@helpers/schedulers/pause';
import makeError from '@helpers/makeError';
import {logger, LogTypes} from '@lib/logger';
import MTTransport, {getMaxPacketLength} from '@lib/mtproto/transports/transport';
import Modes from '@config/modes';
import transportController from '@lib/mtproto/transports/controller';
// import networkStats from '@lib/mtproto/networkStats';

const TEST_DROPPING_REQUESTS: TrueDcId = undefined;

export default class HTTP implements MTTransport {
  public noScheduler: boolean;
  private log: ReturnType<typeof logger>;

  private pending: Array<{
    resolve: (body: Uint8Array) => void,
    reject: any,
    body: Uint8Array
  }> = [];
  private releasing: boolean;

  public connected: boolean;
  private destroyed: boolean;
  private debug: boolean;

  constructor(
    protected dcId: DcId,
    protected url: string,
    logSuffix: string
  ) {
    this.debug = Modes.debug && false;

    let logTypes = LogTypes.Error | LogTypes.Log;
    if(this.debug) logTypes |= LogTypes.Debug;

    this.log = logger(`HTTP-${dcId}` + logSuffix, logTypes);
    this.log('constructor');

    this.connected = false;
  }

  public _send(
    body: Uint8Array,
    mode?: RequestMode,
    timeoutMs = 30000
  ) {
    this.debug && this.log.debug('-> body length to send:', body.length);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    // networkStats.addSent(this.dcId, length);
    return fetch(this.url, {method: 'POST', body: body as BodyInit, mode, signal: controller.signal})
    .then(async(response) => {
      if(response.status !== 200 && !mode) {
        // * its body is of no use, and of any length
        this.log.error('not 200', response.status);
        controller.abort();
        throw response;
      }

      this.setConnected(true);

      // * test resending by dropping random request
      if(TEST_DROPPING_REQUESTS && this.dcId === TEST_DROPPING_REQUESTS && Math.random() > .5) {
        controller.abort();
        throw 'test';
      }

      // * the requests are plain until a networker takes the transport
      return this.readBody(response, getMaxPacketLength(!this.noScheduler), controller);
    }).catch((err) => {
      this.setConnected(false);
      throw err;
    }).finally(() => {
      clearTimeout(timeout);
    });
  }

  private async readBody(response: Response, maxLength: number, controller: AbortController) {
    // * an opaque answer (`no-cors`) has no body
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while(reader) {
      const {done, value} = await reader.read();
      if(done) {
        break;
      }

      length += value.byteLength;
      if(length > maxLength) {
        controller.abort();
        throw makeError('NETWORK_BAD_RESPONSE', 'Too long response: ' + length);
      }

      chunks.push(value);
    }

    // networkStats.addReceived(this.dcId, length);
    if(chunks.length === 1) {
      return chunks[0];
    }

    // * one by one: there can be more chunks than a call takes arguments
    const bytes = new Uint8Array(length);
    let offset = 0;
    for(const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return bytes;
  }

  private setConnected(connected: boolean) {
    if(this.connected === connected || this.destroyed) {
      return;
    }

    this.connected = connected;

    if(import.meta.env.VITE_MTPROTO_AUTO && Modes.multipleTransports) {
      transportController.setTransportValue('https', connected, this);
    }
  }

  public destroy() {
    this.setConnected(false);
    this.destroyed = true;
    this.pending.forEach((pending) => pending.reject());
    this.pending.length = 0;
  }

  public send(body: Uint8Array) {
    if(this.noScheduler) {
      return this._send(body);
    } else {
      const promise = new Promise<typeof body>((resolve, reject) => {
        this.pending.push({resolve, reject, body});
      });

      this.releasePending();

      return promise;
    }
  }

  /**
   * ! will resend the request on error
   */
  private async releasePending() {
    if(this.releasing) return;

    this.releasing = true;
    // this.log('-> messages to send:', this.pending.length);
    for(let i = 0; i < this.pending.length; ++i) {
      const pending = this.pending[i];
      const {body, resolve, reject} = pending;

      try {
        const result = await this._send(body);
        resolve(result);
        this.pending.splice(i, 1);
      } catch(err) {
        this.log.error('Send plain request error:', err);

        // * over HTTP a transport error comes as the status code: a request the server has refused
        // * (404 - it does not know the key exchange, or no longer) is refused again, and what made it
        // * is started over, as for the error code over a socket. What did not come back goes again
        const status = (err as Response)?.status;
        if(status >= 400 && status < 500 && status !== 429) {
          this.pending.splice(i, 1);
          reject(-status);
        } else {
          await pause(5000);
        }
      }

      --i;
    }

    this.releasing = false;
  }
}
