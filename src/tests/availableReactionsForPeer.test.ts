import {Reaction} from '@layer';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import '@helpers/peerIdPolyfill';

const fire: Reaction = {_: 'reactionEmoji', emoticon: '🔥'};
const heart: Reaction = {_: 'reactionEmoji', emoticon: '❤'};
const channelPeerId = (100 as ChatId).toPeerId(true);
const userPeerId = (200 as UserId).toPeerId(false);

function makeManager(opts: {topReactions: Reaction[], quickReaction?: Reaction, paid?: boolean}) {
  return Object.assign(Object.create(AppReactionsManager.prototype), {
    getActiveAvailableReactions: (): unknown[] => [],
    getTopReactions: () => opts.topReactions,
    getQuickReaction: () => opts.quickReaction,
    appProfileManager: {
      getChatFull: () => ({
        _: 'channelFull',
        pFlags: {paid_reactions_available: opts.paid},
        available_reactions: {_: 'chatReactionsAll', pFlags: {allow_custom: true}}
      })
    }
  }) as AppReactionsManager;
}

describe('AppReactionsManager.getAvailableReactionsForPeer', () => {
  it('does not add the paid star to the shared top reactions list', async() => {
    const top = [fire, heart];
    const manager = makeManager({topReactions: top, quickReaction: fire, paid: true});

    const p = await manager.getAvailableReactionsForPeer(channelPeerId);

    expect(p.reactions[0]._).toBe('reactionPaid');
    expect(top).toEqual([fire, heart]);
  });

  it('does not throw when the config has no default reaction', async() => {
    const manager = makeManager({topReactions: [fire, heart], quickReaction: undefined});

    expect(() => manager.getAvailableReactionsForPeer(userPeerId, true)).not.toThrow();
    expect(() => manager.getAvailableReactionsForPeer(channelPeerId, true)).not.toThrow();

    const user = await manager.getAvailableReactionsForPeer(userPeerId, true);
    const channel = await manager.getAvailableReactionsForPeer(channelPeerId, true);

    expect(user.reactions).toEqual([fire, heart]);
    expect(channel.reactions).toEqual([fire, heart]);
  });
});
