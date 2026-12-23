import EventListenerBase from '@helpers/eventListenerBase';
import {MTConnection, MTConnectionEvents} from '@lib/mtproto/transports/transport';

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
