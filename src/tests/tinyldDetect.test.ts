import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

/*
 * The language detector's worker holds its model, megabytes of it, and is asked in bursts: it goes
 * once it has been idle a while and is made again for the next question.
 */

class FakeWorker {
  public static made: FakeWorker[] = [];
  public terminated = false;
  private listener: (e: {data: any}) => void;

  constructor() {
    FakeWorker.made.push(this);
  }

  public addEventListener(_type: string, listener: (e: {data: any}) => void) {
    this.listener = listener;
  }

  public postMessage({text}: {text: string}) {
    // * answered later, as a worker does
    setTimeout(() => this.listener({data: {lang: text === 'привет' ? 'ru' : 'en'}}), 5);
  }

  public terminate() {
    this.terminated = true;
  }
}

describe('language detector worker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeWorker.made = [];
    vi.stubGlobal('Worker', FakeWorker);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('answers a burst from one worker and lets it go once idle', async() => {
    const {default: detectLanguage, DETECTOR_IDLE_TIMEOUT} = await import('@lib/tinyld/detect');
    const answers = Promise.all([detectLanguage('hello'), detectLanguage('привет')]);
    await vi.advanceTimersByTimeAsync(10);
    expect(await answers).toEqual(['en', 'ru']);
    expect(FakeWorker.made.length).toBe(1);

    // * a question within the idle time keeps the same worker
    await vi.advanceTimersByTimeAsync(DETECTOR_IDLE_TIMEOUT - 100);
    const again = detectLanguage('hello');
    await vi.advanceTimersByTimeAsync(10);
    expect(await again).toBe('en');
    expect(FakeWorker.made.length).toBe(1);
    expect(FakeWorker.made[0].terminated).toBe(false);

    await vi.advanceTimersByTimeAsync(DETECTOR_IDLE_TIMEOUT);
    expect(FakeWorker.made[0].terminated).toBe(true);

    // * the next question makes a new one
    const later = detectLanguage('привет');
    await vi.advanceTimersByTimeAsync(10);
    expect(await later).toBe('ru');
    expect(FakeWorker.made.length).toBe(2);
    expect(FakeWorker.made[1].terminated).toBe(false);
  });

  test('is not let go while a question is still unanswered', async() => {
    const {default: detectLanguage, DETECTOR_IDLE_TIMEOUT} = await import('@lib/tinyld/detect');
    const first = detectLanguage('hello');
    await vi.advanceTimersByTimeAsync(10);
    await first;

    // * asked right before the idle time is out (it runs from the answer, 5 ms in): its answer comes
    // * after, from the same worker
    await vi.advanceTimersByTimeAsync(DETECTOR_IDLE_TIMEOUT - 10);
    const second = detectLanguage('привет');
    await vi.advanceTimersByTimeAsync(2);
    expect(FakeWorker.made[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(await second).toBe('ru');
    expect(FakeWorker.made.length).toBe(1);
  });
});
