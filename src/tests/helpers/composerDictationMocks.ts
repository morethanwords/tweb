// vi.mock factories; each suite mocks itself: `vi.mock(path, async() => (await import('@/tests/helpers/composerDictationMocks')).tinyAsr())`
export {createToastMock as toast} from '@/tests/mocks/toast';

export const getStream = () => ({default: vi.fn()});

export const mediaPlayback = () => ({default: {
  setSingleMedia: vi.fn(() => vi.fn()),
  getPlayingMedia: vi.fn((): HTMLMediaElement | undefined => undefined),
  toggleSwitchers: vi.fn()
}});

const availabilityListeners = new Set<() => void>();
export const changeSpeechAvailability = () => availabilityListeners.forEach((listener) => listener());

export const speechAvailability = () => ({
  isSpeechToTextAllowed: vi.fn(() => true),
  isOnDeviceSpeechAvailable: vi.fn(() => true),
  hasTinyAsrCatalog: () => true,
  canAutoDownloadSpeechModels: () => true,
  onSpeechToTextAvailabilityChange: (listener: () => void) => {
    availabilityListeners.add(listener);
    return () => availabilityListeners.delete(listener);
  }
});

// * the browser's recognizer here: the on-device models do not run (no SIMD, AudioWorklet, DecompressionStream)
export const tinyAsr = () => ({
  TINYASR_MODELS: [] as unknown[],
  getTinyAsrModels: (): unknown[] => [],
  hasTinyAsrModels: () => false,
  isTinyAsrSupported: () => false,
  getTinyAsrModel: (): undefined => undefined,
  getTinyAsrBases: (): string[] => [],
  getTinyAsrVariants: (): string[] => [],
  getTinyAsrModelStatus: async() => 'missing',
  getInstalledTinyAsrModels: async(): Promise<string[]> => [],
  getLastSpokenLanguage: () => '',
  isTinyAsrInstalled: async() => false,
  createCaptureContext: vi.fn(),
  getDownloadBytes: async() => 0,
  installTinyAsr: vi.fn(),
  prewarmTinyAsr: vi.fn(),
  startTinyAsr: vi.fn()
});
