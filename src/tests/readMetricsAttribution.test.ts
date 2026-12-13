import ReadMetricsTracker, {FinalizedReadMetric} from '@helpers/readMetricsTracker';
import '@helpers/peerIdPolyfill';

// A feed of many channels' posts reads each post of its own channel, with where it was read and what brought it there;
// a read is of one attribution — the post's layout changing (Show more) ends it and starts the next, as on iOS.

const A = (1 as ChatId).toPeerId(true), B = (2 as ChatId).toPeerId(true);

describe('Read metrics of a feed', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const read = (tracker: ReadMetricsTracker, posts: [PeerId, string][]) => {
    tracker.startBatch(undefined, 0, 1000);
    posts.forEach(([peerId, role], index) => tracker.push(7, index * 100, 100, {
      peerId,
      attribution: {surface: 'feed', recommendation_id: 9, recommendation_rank: index, recommendation_role: role}
    }));
    tracker.endBatch();
  };

  test('reads posts of the same number in two channels apart, each with its attribution', () => {
    const finalized: FinalizedReadMetric[] = [];
    const tracker = new ReadMetricsTracker((metric) => finalized.push(metric));
    read(tracker, [[A, 'card'], [B, 'card']]);
    vi.advanceTimersByTime(2000);
    tracker.finalizeAll();
    expect(finalized.map(({peerId, metric}) => [peerId, metric.msg_id, metric.recommendation_rank, metric.recommendation_role, metric.surface])).toEqual([
      [A, 7, 0, 'card', 'feed'],
      [B, 7, 1, 'card', 'feed']
    ]);
  });

  test('a new layout ends the read and starts the next', () => {
    const finalized: FinalizedReadMetric[] = [];
    const tracker = new ReadMetricsTracker((metric) => finalized.push(metric));
    read(tracker, [[A, 'cut']]);
    vi.advanceTimersByTime(2000);
    read(tracker, [[A, 'whole']]);
    vi.advanceTimersByTime(2000);
    expect(finalized.map(({metric}) => metric.recommendation_role)).toEqual(['cut']);
    tracker.finalizeAll();
    expect(finalized.map(({metric}) => metric.recommendation_role)).toEqual(['cut', 'whole']);
    expect(finalized[0].metric.view_id).not.toBe(finalized[1].metric.view_id);
  });
});
