/**
 * The first of these durations that is known, else 0: a media element reports Infinity for a stream and NaN without
 * its metadata until then, and a caller may hand either on as its own
 */
export default function getKnownDuration(...durations: number[]) {
  for(const duration of durations) {
    if(Number.isFinite(duration) && duration > 0) {
      return duration;
    }
  }

  return 0;
}
