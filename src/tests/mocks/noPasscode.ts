// A worker is told by its tab whether there is a passcode: with no tab in a test, reading an account would wait for good
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false, resolveDeferred: () => {}}}));
