import EventListenerBase from '@helpers/eventListenerBase';
import {MTConnection, MTConnectionEvents} from '@lib/mtproto/transports/transport';

/**
 * A transport's socket with no network: every one made is kept in `instances`, with the address it was made for and
 * what was sent on it, and closing it says so as a socket does
 */
export default class FakeConnection extends EventListenerBase<MTConnectionEvents> implements MTConnection {
  public static instances: FakeConnection[] = [];
  public sent: Uint8Array[] = [];

  constructor(public dcId?: number, public url?: string) {
    super();
    FakeConnection.instances.push(this);
  }

  public send = (body: Uint8Array) => {
    this.sent.push(body.slice());
  };

  public close = () => {
    this.dispatchEvent('close');
  };
}
