export const GROUP_CALL_PARTICIPANTS_LOAD_LIMIT = 100;
// Enough to name a few people in the conference join confirmation and still know there are more (tdesktop's page size there)
export const CONFERENCE_PREVIEW_PARTICIPANTS_LIMIT = 5;

export const enum GroupCallVideoQuality {
  Thumbnail = 0,
  Medium = 1,
  Full = 2
};

// The video RTP payload formats use a 90 kHz clock (RFC 6184 and RFC 7741).
export const VIDEO_RTP_CLOCKRATE = 90000;

export const RTMP_UNIFIED_CHANNEL_ID = 1;
export const RTMP_UNIFIED_QUALITY = GroupCallVideoQuality.Full;

// TdE2E per-frame encryption channel ids. Each distinct outgoing stream gets its own channel so their per-(sender, channel)
// replay windows don't contend: main audio + camera video share 0, the screen-share connection's video has 1.
// Unrelated to RTMP_UNIFIED_CHANNEL_ID, an SFU media channel.
export const E2E_MAIN_CHANNEL_ID = 0;
export const E2E_SCREENCAST_CHANNEL_ID = 1;

// Inbound 1-on-1 signaling is gzipped by the peer. Bound the inflated size as tgcalls does, so a peer cannot turn a 1 MiB packet into a gigabyte in the tab.
export const P2P_SIGNALING_MAX_INFLATED_BYTES = 2 * 1024 * 1024;

// The defaults every client has for the server's `call_receive_timeout_ms` (no device of the callee has got the call yet) and `call_ring_timeout_ms` (it rings; a conference invitation too).
export const CALL_RECEIVE_TIMEOUT = 20e3;
export const CALL_RING_TIMEOUT = 90e3;

// How long an accepted call may take to agree on the key, or one that lost its connection to get it back.
export const CALL_CONNECT_TIMEOUT = 45e3;

// tgcalls' replay window of 1-on-1 signaling (kKeepIncomingCountersCount): a counter already seen, or older than the smallest kept, is refused.
export const P2P_SIGNALING_INCOMING_COUNTERS_KEPT = 64;

// Both queues are fed by the peer, so both are bounded, the oldest entry going first: encrypted packets wait for the key, ICE candidates for their negotiation.
export const P2P_SIGNALING_MAX_QUEUED_PACKETS = 64;
export const P2P_MAX_PENDING_CANDIDATES = 256;

// Candidates handed to the browser are bounded too: it pairs each with every candidate of ours and cannot forget them, so closing the connection waits on the main thread for all that work.
// This many per set of the peer's ICE credentials (a gathering makes about ten); new credentials make the browser drop the old pairs slowly, so the count restarts at most this often.
export const P2P_MAX_REMOTE_CANDIDATES = 256;
export const P2P_REMOTE_CANDIDATES_PERIOD = 30e3;

export const CALL_WAITING_RING_VOLUME = 0.3;

export const CONFERENCE_CALL_SLUG_REGEXP = /^[A-Za-z0-9_-]{1,64}$/;

export const CALL_SIGNAL_BARS_COUNT = 4;

// How long an asked-for unmute stays armed while the server has yet to confirm it: short-lived so a much later row cannot surprise-open the microphone.
export const UNMUTE_INTENT_TTL_MS = 15000;
