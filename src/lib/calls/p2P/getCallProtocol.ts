/*
 * Originally from:
 * https://github.com/evgeny-nadymov/telegram-react
 * Copyright (C) 2018 Evgeny Nadymov
 * https://github.com/evgeny-nadymov/telegram-react/blob/master/LICENSE
 */

import {PhoneCallProtocol} from '@layer';

// '13.0.0' (v3) = structured NegotiateChannels signaling, encryptRawPacket crypto, gzip payloads, SCTP-framed signaling.
export const CALL_PROTOCOL_LIBRARY_VERSIONS = ['13.0.0'];

export default function getCallProtocol(): PhoneCallProtocol {
  return {
    _: 'phoneCallProtocol',
    pFlags: {
      udp_p2p: true,
      udp_reflector: true
    },
    min_layer: 65,
    max_layer: 92,
    library_versions: CALL_PROTOCOL_LIBRARY_VERSIONS
  };
}
