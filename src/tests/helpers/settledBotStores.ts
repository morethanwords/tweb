export const SETTLED_BOT_STORES_USER = 777 as PeerId;

export const SETTLED_BOT_STORES = {
  getBotStoresUser: (): PeerId => SETTLED_BOT_STORES_USER,
  settleBotStore: async() => true,
  whileBotStoreStays: <T>(task: () => Promise<T>) => task(),
  assertBotStoreSettled: async(): Promise<void> => {}
};
