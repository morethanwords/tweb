// vi.mock factories; each suite mocks itself: `vi.mock(path, async() => (await import('@/tests/helpers/composerDictationMocks')).tinyAsr())`

export const toast = () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()});

export const getStream = () => ({default: vi.fn()});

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
