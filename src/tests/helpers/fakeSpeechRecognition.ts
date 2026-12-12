import type {SpeechRecognitionOptions} from '@lib/dictation/speechRecognition';

type FakeResult = {0: {transcript: string}, length: 1, isFinal: boolean};

export class FakeSpeechRecognition extends EventTarget {
  public static instances: FakeSpeechRecognition[] = [];
  public static available = vi.fn(async(_options: SpeechRecognitionOptions) => 'available');
  public static install = vi.fn(async(_options: SpeechRecognitionOptions) => true);

  public lang: string;
  public continuous: boolean;
  public interimResults: boolean;
  public maxAlternatives: number;
  public processLocally: boolean;
  public startArgs: unknown[];
  public results: FakeResult[] = [];
  public stop = vi.fn();
  public abort = vi.fn();

  constructor() {
    super();
    FakeSpeechRecognition.instances.push(this);
  }

  public start(...args: unknown[]) {
    this.startArgs = args;
  }

  public emit(pieces: [string, boolean][]) {
    let index = this.results.findIndex((result) => !result.isFinal);
    if(index === -1) index = this.results.length;
    this.results.length = index;
    for(const [transcript, isFinal] of pieces) {
      this.results.push({0: {transcript}, length: 1, isFinal});
    }

    this.dispatchEvent(Object.assign(new Event('result'), {resultIndex: index, results: this.results}));
  }

  public fail(error: string) {
    this.dispatchEvent(Object.assign(new Event('error'), {error}));
  }

  public end() {
    this.dispatchEvent(new Event('end'));
  }
}

const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';
const CHROME_BRANDS = [{brand: 'Google Chrome'}, {brand: 'Chromium'}, {brand: 'Not=A?Brand'}];

export function useFakeSpeechRecognition() {
  const state = {userAgent: CHROME_UA, brands: CHROME_BRANDS as {brand: string}[] | undefined, languages: ['en-US', 'en']};

  beforeEach(() => {
    state.userAgent = CHROME_UA;
    state.brands = CHROME_BRANDS;
    state.languages = ['en-US', 'en'];
    vi.spyOn(navigator, 'userAgent', 'get').mockImplementation(() => state.userAgent);
    vi.spyOn(navigator, 'languages', 'get').mockImplementation(() => state.languages);
    Object.defineProperty(navigator, 'userAgentData', {configurable: true, get: () => state.brands && {brands: state.brands}});
    (globalThis as any).SpeechRecognition = FakeSpeechRecognition;
    FakeSpeechRecognition.instances = [];
    FakeSpeechRecognition.available.mockReset().mockImplementation(async() => 'available');
    FakeSpeechRecognition.install.mockReset().mockImplementation(async() => true);
  });

  afterEach(() => {
    delete (globalThis as any).SpeechRecognition;
    delete (globalThis as any).webkitSpeechRecognition;
    delete (navigator as any).userAgentData;
    vi.restoreAllMocks();
  });

  return state;
}
