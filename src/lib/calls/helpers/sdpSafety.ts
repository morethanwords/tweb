// A CR or LF in an interpolated SDP value ends the line early, so a peer would write our session description. These fields
// have no use for one: a violation is rejected, not sanitised.

import type {GroupCallParticipantVideoSourceGroup} from '@layer';
import type {GroupCallConnectionTransport, P2PMediaContent, P2PMessage, UpdateGroupCallConnectionData} from '@lib/calls/types';
import {P2P_MAX_PENDING_CANDIDATES} from '@lib/calls/constants';
import {isRecord} from '@helpers/object/isObject';

type InitialSetup = Extract<P2PMessage, {'@type': 'InitialSetup'}>;
type Candidates = Extract<P2PMessage, {'@type': 'Candidates'}>;

export function isSdpSafeString(value: unknown): value is string {
  return typeof value === 'string' && !/[\r\n\0]/.test(value);
}

function isNonEmptySdpString(value: unknown): value is string {
  return isSdpSafeString(value) && value.length > 0;
}

/** Validates types as well as line safety: template interpolation calls toString, so a JSON array like `["x\r\na=candidate:evil"]` would smuggle a second SDP line. */
export function isSdpSafeSetup(setup: unknown): setup is InitialSetup {
  if(!isRecord(setup) || setup['@type'] !== 'InitialSetup') {
    return false;
  }

  if(!isNonEmptySdpString(setup.ufrag) || !isNonEmptySdpString(setup.pwd)) {
    return false;
  }
  if(typeof setup.renomination !== 'boolean') {
    return false;
  }
  if(!Array.isArray(setup.fingerprints) || !setup.fingerprints.length) {
    return false;
  }

  return setup.fingerprints.every((fingerprint) => {
    return isRecord(fingerprint) &&
      isNonEmptySdpString(fingerprint.hash) &&
      isNonEmptySdpString(fingerprint.fingerprint) &&
      isNonEmptySdpString(fingerprint.setup);
  });
}

// Everything else the builders interpolate also comes from peer/SFU JSON: validate the shape they assume (an integer wherever
// `${n}` is emitted, a printable token for strings) and bound every array.

const SDP_TOKEN = /^[\x21-\x7e]{1,256}$/;
const SETUP_ROLES = new Set(['active', 'passive', 'actpass']);
const CANDIDATE_FIELDS = ['foundation', 'component', 'protocol', 'priority', 'ip', 'port', 'type', 'generation'] as const;
const CANDIDATE_OPTIONAL_FIELDS = ['id', 'network', 'rel-addr', 'rel-port'] as const;
const MAX_CONTENTS = 8;
const MAX_PAYLOAD_TYPES = 64;
const MAX_RTP_EXTENSIONS = 32;
const MAX_FEEDBACK_TYPES = 16;
const MAX_PARAMETERS = 32;
const MAX_SSRC_GROUPS = 8;
const MAX_SSRCS_PER_GROUP = 8;
const MAX_SERVER_SOURCES = 64;
const MAX_CANDIDATES = 64;
const MAX_FINGERPRINTS = 8;
// An ICE candidate line: the browser keeps what it parses out of it (foundation, hostname) for the call.
const MAX_ICE_CANDIDATE_LENGTH = 512;

function isSdpToken(value: unknown): value is string {
  return typeof value === 'string' && SDP_TOKEN.test(value);
}

// Optional string fields travel as '' when absent (tgcalls emits `subtype: ""`).
function isOptionalSdpToken(value: unknown): boolean {
  return value === undefined || value === '' || isSdpToken(value);
}

function isSdpInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
}

// A 32-bit integer, as a number or a decimal string; the server sends sources signed, so negatives are ordinary.
function isSdpSsrc(value: unknown): boolean {
  const n = typeof value === 'string' && /^-?\d{1,10}$/.test(value) ? Number(value) : value;
  return Number.isInteger(n) && (n as number) >= -0x80000000 && (n as number) <= 0xffffffff;
}

function isBoundedArray(value: unknown, max: number): value is unknown[] {
  return Array.isArray(value) && value.length <= max;
}

function isSdpSafeFeedbackTypes(value: unknown): boolean {
  if(value === undefined) return true;
  return isBoundedArray(value, MAX_FEEDBACK_TYPES) && value.every((fb) => {
    return isRecord(fb) && isSdpToken(fb.type) && isOptionalSdpToken(fb.subtype);
  });
}

function isSdpSafeParameters(value: unknown): boolean {
  if(value === undefined) return true;
  if(Array.isArray(value)) return !value.length; // the SFU sends [] for "none"
  if(!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length <= MAX_PARAMETERS && keys.every((key) => {
    const parameter = value[key];
    return isSdpToken(key) && (isOptionalSdpToken(parameter) || isSdpInteger(parameter));
  });
}

function isSdpSafePayloadType(value: unknown): boolean {
  return isRecord(value) &&
    isSdpInteger(value.id, 127) &&
    isSdpToken(value.name) &&
    isSdpInteger(value.clockrate) &&
    (value.channels === undefined || isSdpInteger(value.channels)) &&
    isSdpSafeFeedbackTypes(value.feedbackTypes) &&
    isSdpSafeFeedbackTypes(value['rtcp-fbs']) &&
    isSdpSafeParameters(value.parameters);
}

function isSdpSafePayloadTypes(value: unknown): boolean {
  return isBoundedArray(value, MAX_PAYLOAD_TYPES) && value.every(isSdpSafePayloadType);
}

function isSdpSafeRtpExtensions(value: unknown): boolean {
  return isBoundedArray(value, MAX_RTP_EXTENSIONS) && value.every((extension) => {
    return isRecord(extension) && isSdpInteger(extension.id) && isSdpToken(extension.uri);
  });
}

function isSdpSafeSsrcGroups(value: unknown, key: 'ssrcs' | 'sources'): boolean {
  return isBoundedArray(value, MAX_SSRC_GROUPS) && value.every((group) => {
    if(!isRecord(group) || !isSdpToken(group.semantics)) return false;
    const sources = group[key];
    return isBoundedArray(sources, MAX_SSRCS_PER_GROUP) && sources.every(isSdpSsrc);
  });
}

// Group-call validators name the offending field (`undefined` means safe): a rejected join has to say which one.
function unsafePayloadTypes(value: unknown, path: string): string | undefined {
  if(!isBoundedArray(value, MAX_PAYLOAD_TYPES)) return path;
  for(let i = 0; i < value.length; ++i) {
    const payloadType = value[i];
    if(!isRecord(payloadType)) return `${path}[${i}]`;
    if(!isSdpInteger(payloadType.id, 127)) return `${path}[${i}].id`;
    if(!isSdpToken(payloadType.name)) return `${path}[${i}].name`;
    if(!isSdpInteger(payloadType.clockrate)) return `${path}[${i}].clockrate`;
    if(payloadType.channels !== undefined && !isSdpInteger(payloadType.channels)) return `${path}[${i}].channels`;
    if(!isSdpSafeFeedbackTypes(payloadType['rtcp-fbs'])) return `${path}[${i}].rtcp-fbs`;
    if(!isSdpSafeParameters(payloadType.parameters)) return `${path}[${i}].parameters`;
  }
}

function unsafeCodec(value: unknown, path: string): string | undefined {
  if(!isRecord(value)) return path;
  const payloadTypes = unsafePayloadTypes(value['payload-types'], `${path}.payload-types`);
  if(payloadTypes) return payloadTypes;
  if(!isSdpSafeRtpExtensions(value['rtp-hdrexts'])) return `${path}.rtp-hdrexts`;
  if(!isOptionalSdpToken(value.endpoint)) return `${path}.endpoint`;
  if(value.server_sources !== undefined &&
    !(isBoundedArray(value.server_sources, MAX_SERVER_SOURCES) && value.server_sources.every(isSdpSsrc))) {
    return `${path}.server_sources`;
  }
}

function unsafeTransport(value: unknown): string | undefined {
  if(!isRecord(value)) return 'transport';
  if(!isSdpToken(value.ufrag)) return 'transport.ufrag';
  if(!isSdpToken(value.pwd)) return 'transport.pwd';
  if(!isOptionalSdpToken(value.xmlns)) return 'transport.xmlns';
  if(value['rtcp-mux'] !== undefined && typeof value['rtcp-mux'] !== 'boolean') return 'transport.rtcp-mux';
  const fingerprints = value.fingerprints;
  if(!isBoundedArray(fingerprints, MAX_FINGERPRINTS) || !fingerprints.length) return 'transport.fingerprints';
  for(let i = 0; i < fingerprints.length; ++i) {
    const fingerprint = fingerprints[i];
    if(!isRecord(fingerprint)) return `transport.fingerprints[${i}]`;
    if(!isSdpToken(fingerprint.hash)) return `transport.fingerprints[${i}].hash`;
    if(!isSdpToken(fingerprint.fingerprint)) return `transport.fingerprints[${i}].fingerprint`;
    if(!SETUP_ROLES.has(fingerprint.setup as string)) return `transport.fingerprints[${i}].setup`;
  }
  const candidates = value.candidates;
  if(candidates === undefined) return;
  if(!isBoundedArray(candidates, MAX_CANDIDATES)) return 'transport.candidates';
  for(let i = 0; i < candidates.length; ++i) {
    const candidate = candidates[i];
    if(!isRecord(candidate)) return `transport.candidates[${i}]`;
    for(const field of CANDIDATE_FIELDS) {
      if(!isSdpToken(candidate[field])) return `transport.candidates[${i}].${field}`;
    }
    for(const field of CANDIDATE_OPTIONAL_FIELDS) {
      if(!isOptionalSdpToken(candidate[field])) return `transport.candidates[${i}].${field}`;
    }
  }
}

export function isSdpSafeContents(contents: unknown): contents is P2PMediaContent[] {
  return isBoundedArray(contents, MAX_CONTENTS) && contents.every((content) => {
    return isRecord(content) &&
      (content.type === 'audio' || content.type === 'video') &&
      isSdpSsrc(content.ssrc) &&
      (content.ssrcGroups === undefined || isSdpSafeSsrcGroups(content.ssrcGroups, 'ssrcs')) &&
      (content.payloadTypes === undefined || isSdpSafePayloadTypes(content.payloadTypes)) &&
      (content.rtpExtensions === undefined || isSdpSafeRtpExtensions(content.rtpExtensions));
  });
}

/** Kept for the rest of the call and echoed in our answer; tgcalls makes it a uint32, this client a counter. */
export function isSdpSafeExchangeId(value: unknown): value is string {
  return isSdpToken(value);
}

// * a client that serializes an RTCIceCandidate as it is sends null for what the candidate does not have
function isAbsent(value: unknown): value is undefined | null {
  return value === undefined || value === null;
}

/** None of it goes into an SDP but all of it is kept (a candidate waits for its negotiation), so each field has a type and a length and the count is bounded. */
export function isSdpSafeCandidates(message: unknown): message is Candidates {
  return isRecord(message) &&
    message['@type'] === 'Candidates' &&
    (isAbsent(message.exchangeId) || isSdpSafeExchangeId(message.exchangeId)) &&
    (isAbsent(message.ufrag) || isOptionalSdpToken(message.ufrag)) &&
    isBoundedArray(message.candidates, P2P_MAX_PENDING_CANDIDATES) &&
    message.candidates.every((candidate) => {
      return isRecord(candidate) &&
        isNonEmptySdpString(candidate.sdpString) &&
        candidate.sdpString.length <= MAX_ICE_CANDIDATE_LENGTH &&
        (isAbsent(candidate.sdpMid) || isOptionalSdpToken(candidate.sdpMid)) &&
        (isAbsent(candidate.sdpMLineIndex) || isSdpInteger(candidate.sdpMLineIndex)) &&
        (isAbsent(candidate.usernameFragment) || isOptionalSdpToken(candidate.usernameFragment));
    });
}

export function isSdpSafeSourceGroups(groups: unknown): groups is GroupCallParticipantVideoSourceGroup[] {
  return isSdpSafeSsrcGroups(groups, 'sources');
}

/** Returns the path of the first field that cannot be interpolated, or undefined when safe. */
export function getUnsafeConnectionDataReason(data: unknown): string | undefined {
  if(!isRecord(data)) return 'data';
  const transport = unsafeTransport(data.transport);
  if(transport) return transport;
  for(const codec of ['audio', 'video', 'screencast'] as const) {
    if(data[codec] === undefined) continue;
    const reason = unsafeCodec(data[codec], codec);
    if(reason) return reason;
  }
}

export function isSdpSafeConnectionData(data: unknown): data is UpdateGroupCallConnectionData {
  return getUnsafeConnectionDataReason(data) === undefined;
}
