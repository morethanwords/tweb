/**
 * AppStoragesManager's answers for a bots' store that is the slot's user's (settleBotStore), for a test of a manager that
 * is not about whose it is
 */
export const SETTLED_BOT_STORES = {
  getBotStoresUser: (): PeerId => undefined,
  settleBotStore: async() => true,
  assertBotStoreSettled: async(): Promise<void> => {}
};
