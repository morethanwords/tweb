import SDPMediaSection from '@lib/calls/sdp/mediaSection';
import SDPSessionSection from '@lib/calls/sdp/sessionSection';

export type AttributeKey = 'group' | 'rtcp' | 'ice-ufrag' |
  'ice-pwd' | 'ice-options' | 'fingerprint' | 'setup' |
  'mid' | 'extmap' | 'sendonly' | 'msid' | 'rtcp-mux' |
  'rtpmap' | 'rtcp-fb' | 'fmtp' | 'ssrc' | 'ssrc-group' |
  'extmap-allow-mixed' | 'msid-semantic';

export type AttributeMap = {[k in AttributeKey]?: boolean};

export default class SDP {
  #session: SDPSessionSection;
  #media: SDPMediaSection[];

  constructor(session: SDP['session'], mediaSections: SDP['media']) {
    this.#session = session;
    this.#media = mediaSections;
  }

  public get session() {
    return this.#session;
  }

  public get media() {
    return this.#media;
  }

  public get bundle() {
    const bundleLine = this.session.lines.find((line) => line.parsed?.key === 'group');
    return bundleLine.value.split(' ').slice(1);
  }

  toString() {
    return this.session.lines
    .concat(...this.media.map((section) => section.lines))
    .map((line) => line.toString()).join('\r\n') + '\r\n';
  }
}
