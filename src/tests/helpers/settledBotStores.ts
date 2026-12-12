export const SETTLED_BOT_STORES = {
  getBotStoresUser: (): PeerId => undefined,
  settleBotStore: async() => true,
  assertBotStoreSettled: async(): Promise<void> => {}
};
