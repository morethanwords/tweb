/**
 * A BroadcastChannel of the origin, for `vi.stubGlobal('BroadcastChannel', SiteBroadcastChannel)`: what one posts, the
 * others of its name get a moment later (a microtask) - those of the same thread too, as a browser's do, but itself
 */
export class SiteBroadcastChannel {
  private static open = new Set<SiteBroadcastChannel>();
  public onmessage: (event: {data: unknown}) => void;

  constructor(public name: string) {
    SiteBroadcastChannel.open.add(this);
  }

  public postMessage(data: unknown) {
    SiteBroadcastChannel.open.forEach((other) => {
      if(other !== this && other.name === this.name) {
        queueMicrotask(() => other.onmessage?.({data: structuredClone(data)}));
      }
    });
  }

  public close() {
    SiteBroadcastChannel.open.delete(this);
  }
}
