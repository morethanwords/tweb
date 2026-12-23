import {IS_FIREFOX} from '@environment/userAgent';

/**
 * Firefox takes a voice chat's or a conference's server side as an offer and answers it, from the join on
 * (GroupCallConnectionInstance), instead of offering itself as the other browsers do:
 * - it keeps its own codec numbers in an offer of its own whatever fixLocalOffer writes there, while the
 *   server sends a participant's stream under its numbers (VP8 100, Opus 111): Firefox receives under them
 *   only as the answerer;
 * - the offerer is ICE-controlling, and so is the server: Firefox never gives way when the server answers a
 *   check with a role conflict (487) but sends the same check until it fails, so about one join in three
 *   hung until rejoined. As the answerer it is controlled from the start, as Telegram's own apps are.
 * A remote offer binds its sections only to transceivers addTrack made, so those are what Firefox sends on.
 */
const ANSWER_SERVER_OFFERS = IS_FIREFOX;

export default ANSWER_SERVER_OFFERS;
