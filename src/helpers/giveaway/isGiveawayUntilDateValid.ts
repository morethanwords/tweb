// All arguments are UNIX timestamps in SECONDS (matching tsNow(true) and the MTProto until_date field).
export default function isGiveawayUntilDateValid(untilDate: number, now: number, periodMax: number) {
  return untilDate > now && untilDate <= now + periodMax;
}
