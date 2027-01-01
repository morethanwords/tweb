import {openBackupDisable, openSignableSend, openWalletWindow, overlay, SANDBOX_FIAT, showWalletAmount, showWalletRecipientQuery} from './wallet';
import {CONTRACT, showConnect, showTransfer} from './walletTonConnect';
import type {WalletLoss} from '@lib/wallet/logoutLoss';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import type {WalletTransaction} from '@layer';
import type {SendPreview} from '@ton/wallet-engine';

import {mockAppConfig} from '../mockManagers';

import {defineScreenshotStories as defineStories, getStory, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';
import waitForElement, {clickInPopup, clickWhenShown, openMenuWhenShown, popupOpenedBy, storyGuard, waitForMenu} from '../waitForElement';

import {
  NOW,
  premiumPromo,
  stickerDocument,
  walletSandboxAddress,
  walletSandboxManagers,
  walletSandboxNfts,
  walletSandboxOtherAddress,
  walletSandboxPublicKey,
  walletSandboxRotationFee,
  walletSandboxTonConnectSessions,
  walletSandboxTransactions,
  walletSandboxUserId
} from '../fixtures';

const NO_FIAT = {fiatPerGram: () => 0, currency: () => 'USD'};

function walletManagersWithoutRates(ctx: PopupStoryContext) {
  const base = walletSandboxManagers()(ctx);
  return {
    ...base,
    appWalletManager: {
      ...base.appWalletManager,
      getRates: () => ({_: 'wallet.rates', rates: {}})
    }
  };
}

async function enterPasscodes(open: () => unknown, ...passcodes: string[]) {
  const current = storyGuard();
  const popup = await popupOpenedBy(open, '.popup.active');
  if(!popup) return;
  const selector = 'input.input-field-input[type="password"]';
  await waitForElement(selector, 50, 20, popup);
  popup.querySelectorAll<HTMLInputElement>(selector).forEach((input, index) => {
    if(passcodes[index] === undefined) return;
    input.value = passcodes[index];
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  await clickInPopup(popup, '.popup-footer-button', current);
}

async function openBackupDisableState(options: {
  fiat: {fiatPerGram: () => number, currency: () => string},
  balance?: string,
  fee?: string,
  press?: boolean
}) {
  await openBackupDisable({
    fiat: options.fiat,
    balance: options.balance,
    quote: {fee: options.fee ?? walletSandboxRotationFee, insufficient: false},
    tick: true,
    press: options.press
  })();
  if(options.press) await waitForElement('.popup [role="alert"]');
}

async function forgetLoss(loss: WalletLoss) {
  const [{default: confirmationPopup}, {describeWalletLoss}] = await Promise.all([
    import('@components/confirmationPopup'),
    import('@lib/wallet/logoutLoss')
  ]);
  confirmationPopup({
    titleLangKey: 'Wallet.Keys.Forget',
    description: describeWalletLoss('Wallet.Keys.ForgetText', loss),
    button: {langKey: 'Wallet.Keys.Forget', isDanger: true}
  }).catch(noop);
}

function transferPreview(): SendPreview {
  return {
    messages: [],
    validUntil: 0,
    messageBocBase64: '',
    emulation: {
      mcBlockSeqno: 0,
      walletFeesNanograms: '5823100',
      traceFeesNanograms: '9100000',
      transactionCount: 1,
      actions: [{
        actionId: 'AAAA' as any,
        kind: 'ton_transfer',
        succeeded: true,
        accounts: [walletSandboxOtherAddress],
        transactionHashes: [],
        detailsJson: JSON.stringify({source: walletSandboxAddress, destination: walletSandboxOtherAddress, value: '1500000000'})
      }],
      transactions: [],
      traceSucceeded: true,
      isIncomplete: false
    }
  };
}

defineStories('Premium & Stars', [
  {
    id: 'premium/semiannual',
    fixtureOnly: true,
    title: 'Telegram Premium — 6-month plan',
    managers: {
      appPaymentsManager: {
        getPremiumPromo: () => ({
          ...premiumPromo,
          period_options: [
            premiumPromo.period_options[1],
            {_: 'premiumSubscriptionOption', pFlags: {}, months: 6, currency: 'EUR', amount: 2499, bot_url: ''},
            premiumPromo.period_options[0]
          ]
        })
      }
    },
    open: async() => {
      const {default: showPremiumPopup} = await import('@components/popups/premium');
      showPremiumPopup({isPremiumActive: false});
    }
  }
]);

defineStories('Mini apps & Misc', [
  {
    id: 'webApp/emojiStatusNoPeriod',
    fixtureOnly: true,
    title: 'Mini app wants to set your emoji status (permanent)',
    open: async(ctx) => {
      const {default: showWebAppEmojiStatusAccessPopup} = await import('@components/popups/webAppEmojiStatusAccess');
      showWebAppEmojiStatusAccessPopup({
        botId: ctx.peer('bot'),
        sticker: stickerDocument,
        onFinish: noop
      });
    }
  },
  {
    id: 'webApp/emojiStatusOffline',
    fixtureOnly: true,
    title: 'Mini app asks for permission to update your emoji status',
    open: async(ctx) => {
      const {default: showWebAppEmojiStatusAccessPopup} = await import('@components/popups/webAppEmojiStatusAccess');
      showWebAppEmojiStatusAccessPopup({
        botId: ctx.peer('bot'),
        defaultStatusEmojis: [stickerDocument],
        onFinish: noop
      });
    }
  }
]);

defineStories('Chat & Messages', ([
  ['lastSeen', 'last seen'],
  ['readTime', 'read time']
] as const).map(([type, label]): Omit<PopupStory, 'group'> => ({
  id: `toggleReadDate/${type}Locked`,
  title: `See ${label} — Premium purchase blocked`,
  managers: {
    apiManager: {
      getAppConfig: () => ({...mockAppConfig, premium_purchase_blocked: true})
    }
  },
  open: async(ctx, onClose) => {
    const [{default: apiManagerProxy}, {default: showToggleReadDatePopup}] = await Promise.all([
      import('@lib/apiManagerProxy'),
      import('@components/popups/toggleReadDate')
    ]);
    const previous = (apiManagerProxy as any).appConfig;
    onClose!(() => {
      (apiManagerProxy as any).appConfig = previous;
    });
    await apiManagerProxy.getAppConfig(true);
    await showToggleReadDatePopup(ctx.peer('private'), type);
  }
})));

defineStories('Star gifts', [
  {
    id: 'gift/transferPicker',
    fixtureOnly: true, // includes synthetic self dialog so selfPresence is shown
    title: 'Transfer a gift — recipient picker with Fragment and self',
    managers: (ctx) => {
      const selfPeerId = ctx.peer('self');
      return {
        appUsersManager: {
          getContactsPeerIds: () => [selfPeerId, ctx.peer('private')],
          isRegularUser: (userId: UserId) => userId !== ctx.peer('bot').toUserId()
        },
        appPeersManager: {
          isRegularUser: (peerId: PeerId) => peerId.isUser() && peerId !== ctx.peer('bot')
        },
        dialogsStorage: {
          getDialogs: ({query}: {query?: string} = {}) => ({
            dialogs: query ? [] : [{
              _: 'dialog',
              pFlags: {},
              peerId: selfPeerId,
              peer: {_: 'peerUser', user_id: selfPeerId.toUserId()},
              top_message: 1,
              read_inbox_max_id: 1,
              read_outbox_max_id: 1,
              unread_count: 0,
              unread_mentions_count: 0,
              unread_reactions_count: 0,
              notify_settings: {_: 'peerNotifySettings', pFlags: {}},
              pts: 1
            }],
            count: 1,
            isEnd: true
          })
        }
      };
    },
    open: async(ctx) => {
      const {default: transferStarGift} = await import('@components/popups/transferStarGift');
      const gift = ctx.uniqueGift();
      void transferStarGift({
        ...gift,
        ownerId: ctx.peer('channel'),
        saved: {...gift.saved!, can_export_at: 1, can_transfer_at: undefined}
      });
    }
  },
  {
    id: 'gift/transferFragmentPassword',
    title: 'Transfer a gift to Fragment — 2FA password',
    managers: {
      passwordManager: {getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: ''})}
    },
    open: async(ctx) => {
      const [{passwordPopup}, {getCollectibleName}] = await Promise.all([
        import('@components/popups/password'),
        import('@appManagers/utils/gifts/getCollectibleName')
      ]);
      const raw = ctx.uniqueGift().raw;
      if(raw._ !== 'starGiftUnique') return;
      void passwordPopup({
        titleLangKey: 'PleaseEnterCurrentPassword',
        descriptionLangKey: 'StarGiftFragmentTransferPassword',
        descriptionLangArgs: [getCollectibleName(raw)],
        button: {langKey: 'Confirm'},
        callback: () => new Promise(() => {})
      }).catch(noop);
    }
  },
  {
    id: 'gift/transferOfferTon',
    fixtureOnly: true,
    title: 'Accept a TON purchase offer for a gift',
    open: async(ctx) => {
      const {transferStarGiftConfirmationPopup} = await import('@components/popups/transferStarGift');
      const gift = ctx.uniqueGift();
      transferStarGiftConfirmationPopup({
        gift,
        recipient: ctx.peer('private'),
        fromOffer: {
          _: 'messageActionStarGiftPurchaseOffer',
          pFlags: {},
          gift: gift.raw,
          price: {_: 'starsTonAmount', amount: '25000000000'},
          expires_at: NOW + 86400
        },
        handleSubmit: noop
      });
    }
  }
]);

defineStories('Wallet', [
  {
    id: 'wallet/loadError',
    fixtureOnly: true,
    title: 'Wallet: failed to load',
    managers: (ctx) => {
      const base = walletSandboxManagers()(ctx);
      const status = {presence: 'error' as const, date: 0};
      return {
        ...base,
        appWalletManager: {
          ...base.appWalletManager,
          getStatus: () => status,
          getCachedStatus: () => status,
          getRememberedStatus: () => status
        }
      };
    },
    open: openWalletWindow
  },
  {
    id: 'wallet/waltFunds',
    fixtureOnly: true,
    title: 'Wallet: existing Walt balance banner',
    managers: (ctx) => {
      const base = walletSandboxManagers()(ctx);
      return {
        ...base,
        appWalletManager: {
          ...base.appWalletManager,
          getExistingWaltBalance: () => ({_: 'wallet.existingWaltBalance', pFlags: {has_balance: true}, url: 'https://t.me/walt'})
        }
      };
    },
    open: openWalletWindow
  },
  {
    id: 'wallet/menuLock',
    fixtureOnly: true,
    title: 'Wallet: header menu with Lock option',
    managers: walletSandboxManagers(),
    open: async(_ctx, onClose) => {
      const [{default: showWalletPopup}, {default: WalletSession}] = await Promise.all([
        import('@components/wallet'),
        import('@lib/wallet/walletSession')
      ]);
      onClose!(overlay(WalletSession.get().vault, {isUnlocked: () => true}));
      await showWalletPopup();
      await openMenuWhenShown('.popup.active .popup-header .btn-menu-toggle');
    }
  },
  {
    id: 'wallet/history/extra',
    fixtureOnly: true,
    title: 'Wallet: incoming collectible and crypto top-up rows',
    managers: (ctx) => {
      const base = walletSandboxManagers({nfts: true})(ctx);
      const history = base.appWalletManager.getTransactions();
      const transactions: WalletTransaction[] = [
        {
          ...history.transactions[6],
          id: '4001:incomingNft',
          amount: '50000000',
          pFlags: {incoming: true}
        },
        {
          ...history.transactions[1],
          id: '4002:cryptoTopUp',
          peer: {_: 'walletTransactionPeerOnramp', address: walletSandboxOtherAddress, provider_name: 'walt'}
        }
      ];
      return {
        ...base,
        appWalletManager: {
          ...base.appWalletManager,
          getTransactions: () => ({...history, transactions})
        }
      };
    },
    open: openWalletWindow
  },
  {
    id: 'wallet/chatCard/anonymous',
    fixtureOnly: true,
    title: 'Wallet: anonymous transfer card in a chat',
    surface: '[data-wallet-chat-cards]',
    managers: walletSandboxManagers(),
    open: async(ctx) => {
      const [{mountWalletChatCards}, {SERVICE_PEER_ID}] = await Promise.all([
        import('../walletChatCards'),
        import('@appManagers/constants')
      ]);
      return mountWalletChatCards({peerId: SERVICE_PEER_ID, selfId: ctx.peer('self'), address: walletSandboxOtherAddress, scene: 'anonymous'});
    }
  },
  ...(['Linked', 'Unlinked'] as const).map((kind) => {
    const story = getStory(kind === 'Linked' ? 'wallet/addressMenu' : 'wallet/addressMenu/unlinked');
    return {
      id: `wallet/addressMenu/open${kind}`,
      fixtureOnly: true,
      title: `Wallet: TON address context menu (${kind.toLowerCase()} user)`,
      surface: '.btn-menu.active',
      managers: story!.managers,
      open: async(ctx: PopupStoryContext) => {
        const cleanup = await story!.open(ctx);
        await clickWhenShown('[data-wallet-address-message] a');
        await waitForMenu();
        return cleanup;
      }
    };
  }),
  {
    id: 'wallet/keys/full',
    fixtureOnly: true,
    title: 'Wallet: keys screen when device holds the key',
    managers: walletSandboxManagers(),
    open: () => openSignableSend({screen: 'keys', params: {}})
  },
  {
    id: 'wallet/keys/forgetLoss',
    fixtureOnly: true, // synthetic loss counts to preview all three logout warnings
    title: 'Wallet: forget key with unbacked, parked and rotating warnings',
    open: () => forgetLoss({unbacked: 1, parked: 2, rotating: 1, unknown: false})
  },
  {
    id: 'wallet/keys/forgetLossUnknown',
    fixtureOnly: true, // synthetic unknown loss state
    title: 'Wallet: forget key when vault loss is unknown',
    open: () => forgetLoss({unbacked: 0, parked: 0, rotating: 0, unknown: true})
  },
  {
    id: 'wallet/collectible/noDesc',
    fixtureOnly: true,
    title: 'Wallet: NFT collectible without a description',
    managers: walletSandboxManagers({nfts: true}),
    open: async() => {
      const {default: showWalletPopup} = await import('@components/wallet');
      showWalletPopup({screen: 'collectible', params: {item: {...walletSandboxNfts[3], description: ''}}});
    }
  },
  {
    id: 'wallet/collectible/notOwned',
    fixtureOnly: true,
    title: 'Wallet: collectible send blocked (not owned)',
    managers: walletSandboxManagers({nfts: true}),
    open: async(ctx, onClose) => {
      const [{default: showWalletPopup}, {default: WalletSession}] = await Promise.all([
        import('@components/wallet'),
        import('@lib/wallet/walletSession')
      ]);
      onClose!(overlay(WalletSession.get(), {
        previewNftTransfer: () => Promise.reject(new Error('NFT transfer is unavailable'))
      }));
      showWalletPopup({screen: 'collectibleSend', params: {
        recipient: {address: walletSandboxOtherAddress, bounce: false, userId: ctx.peer('private').toUserId(), publicKey: walletSandboxPublicKey},
        nft: walletSandboxNfts[0]
      }});
      await waitForElement('.popup [data-screen="collectibleSend"] [role="alert"]');
    }
  },
  {
    id: 'wallet/transaction/feeUnknown',
    fixtureOnly: true,
    title: 'Wallet: transfer from a chat whose fee lookup failed',
    managers: (ctx) => {
      const base = walletSandboxManagers()(ctx);
      return {
        ...base,
        appWalletManager: {
          ...base.appWalletManager,
          getTransactionsByIds: () => Promise.reject({type: 'NETWORK_BAD_RESPONSE'})
        }
      };
    },
    open: (ctx) => getStory('wallet/transaction/chatLoading')!.open(ctx)
  },
  {
    id: 'wallet/transaction/unknownAddress',
    fixtureOnly: true,
    title: 'Wallet: transfer with an unknown peer address',
    managers: walletSandboxManagers(),
    open: async(ctx) => {
      const {default: showWalletTransactionPopup} = await import('@components/wallet/transactionPopup');
      const base = walletSandboxTransactions(ctx.peer('private').toUserId())[2];
      await showWalletTransactionPopup({
        transaction: {
          ...base,
          id: '4003:unknownPeer',
          peer: {_: 'walletTransactionPeerUnknown'} as any
        }
      });
    }
  },
  {
    id: 'wallet/recipient/invalidSettled',
    fixtureOnly: true,
    title: 'Wallet: invalid TON address placeholder',
    managers: walletSandboxManagers(),
    open: async() => {
      await showWalletRecipientQuery(walletSandboxOtherAddress.slice(0, -2) + 'Pa');
      await waitForElement('.popup [data-screen="recipient"] [role="status"]', 100, 50);
    }
  },
  {
    id: 'wallet/recipient/noResults',
    fixtureOnly: true,
    title: 'Wallet: .ton domain not found',
    managers: walletSandboxManagers(),
    open: async(_ctx, onClose) => {
      const {default: WalletSession} = await import('@lib/wallet/walletSession');
      onClose!(overlay(WalletSession.get(), {
        getClient: async() => ({resolveDns: async(): Promise<string | undefined> => undefined}) as any
      }));
      await showWalletRecipientQuery('unknown-sandbox-name.ton');
      await waitForElement('.popup [data-screen="recipient"] [role="status"]', 100, 50);
    }
  },
  {
    id: 'wallet/amount/recipientInfo',
    fixtureOnly: true,
    title: 'Wallet: recipient address linked to a Telegram user',
    managers: walletSandboxManagers(),
    open: async(ctx) => {
      await showWalletAmount(ctx);
      await clickWhenShown('.popup [data-screen="amount"] button[class*="chipHelp"]');
      const confirm = await waitForElement('.popup.popup-confirmation.active', 100, 50);
      if(confirm) {
        await pause(250);
        await Promise.all(confirm.getAnimations({subtree: true}).map((animation) => animation.finished.catch(noop)));
      }
    }
  },
  {
    id: 'wallet/gramInfo/noRate',
    fixtureOnly: true, // synthetic empty wallet fiat rates
    title: 'Wallet: what is Gram (without fiat rate)',
    managers: walletManagersWithoutRates,
    open: async() => {
      const {showWalletGramInfoPopup} = await import('@components/wallet/howItWorks');
      await showWalletGramInfoPopup();
    }
  },
  {
    id: 'wallet/firstGrams/noRate',
    fixtureOnly: true, // synthetic empty wallet fiat rates
    title: 'Wallet: your first Grams (without fiat rate)',
    managers: (ctx) => ({...walletManagersWithoutRates(ctx), appPromoManager: {dismissSuggestion: (): void => undefined}}),
    open: async() => {
      const {showWalletFirstGramsPopup} = await import('@components/wallet/firstGrams');
      void showWalletFirstGramsPopup();
    }
  },
  {
    id: 'wallet/tonConnect/transferNoRate',
    fixtureOnly: true,
    title: 'Wallet: TON Connect transfer fee without fiat rate',
    managers: walletManagersWithoutRates,
    open: () => showTransfer(Promise.resolve(transferPreview()), [
      {address: walletSandboxOtherAddress, amount: '1500000000'},
      {address: CONTRACT, amount: '50000000'}
    ])
  },
  {
    id: 'wallet/tonConnect/appsEmpty',
    fixtureOnly: true,
    title: 'Wallet: connected apps (empty)',
    managers: (ctx) => {
      const base = walletSandboxManagers()(ctx);
      return {
        ...base,
        appWalletManager: {
          ...base.appWalletManager,
          getTonConnectSessions: () => [] as any[],
          getCachedTonConnectSessions: () => [] as any[]
        }
      };
    },
    open: async() => {
      const {default: showWalletPopup} = await import('@components/wallet');
      showWalletPopup({screen: 'apps'});
    }
  },
  {
    id: 'wallet/tonConnect/appUnknown',
    fixtureOnly: true,
    title: 'Wallet: connected app with no manifest name',
    managers: walletSandboxManagers(),
    open: async() => {
      const [{showTonConnectAppPopup}, {default: rootScope}] = await Promise.all([
        import('@components/wallet/tonConnect/appsScreen'),
        import('@lib/rootScope')
      ]);
      const status = await rootScope.managers.appWalletManager.getStatus();
      showTonConnectAppPopup({
        session: {...walletSandboxTonConnectSessions[0], manifest: undefined as any},
        status
      });
    }
  },
  {
    id: 'wallet/tonConnect/connectExpired',
    fixtureOnly: true,
    title: 'Wallet: connect link expired',
    managers: walletSandboxManagers(),
    open: () => showConnect('notice', 'Wallet.Connect.Expired')
  },
  {
    id: 'wallet/tonConnect/connectManifestMissing',
    fixtureOnly: true,
    title: 'Wallet: app manifest missing',
    managers: walletSandboxManagers(),
    open: () => showConnect('notice', 'Wallet.Connect.ManifestMissing')
  },
  {
    id: 'wallet/vault/turnOff',
    fixtureOnly: true,
    title: 'Wallet: turn off vault passcode',
    open: async() => {
      const [{showWalletPasscodeSettings}, {default: WalletVault}] = await Promise.all([
        import('@components/wallet/vaultPrompts'),
        import('@lib/wallet/vault')
      ]);
      const vault = new WalletVault(walletSandboxUserId);
      vault.getKind = async() => 'passcode';
      showWalletPasscodeSettings(vault);
      await waitForElement('.popup .popup-buttons .popup-button');
      document.querySelectorAll<HTMLElement>('.popup .popup-buttons .popup-button')[1]?.click();
    }
  },
  {
    id: 'wallet/vault/short',
    fixtureOnly: true, // enters a test passcode
    title: 'Wallet: new vault passcode too short',
    open: (ctx) => enterPasscodes(() => getStory('wallet/vault/create')!.open(ctx), '12')
  },
  {
    id: 'wallet/vault/mismatch',
    fixtureOnly: true, // enters a test passcode
    title: 'Wallet: repeated vault passcode does not match',
    open: (ctx) => enterPasscodes(() => getStory('wallet/vault/create')!.open(ctx), '1234', '5678')
  },
  {
    id: 'wallet/vault/wrong',
    fixtureOnly: true,
    title: 'Wallet: wrong vault passcode entered',
    open: async() => {
      const [{showWalletVaultUnlockPopup}, {default: WalletVault}] = await Promise.all([
        import('@components/wallet/vaultPrompts'),
        import('@lib/wallet/vault')
      ]);
      const vault = new WalletVault(walletSandboxUserId);
      const key = 'tweb-wallet-unlock:' + walletSandboxUserId;
      localStorage.removeItem(key);
      vault.unlock = async() => false;
      await enterPasscodes(() => void showWalletVaultUnlockPopup(vault).catch(noop), '1234');
      await pause(300);
      localStorage.removeItem(key);
    }
  },
  {
    id: 'wallet/backup/disableUpdateNoFiat',
    fixtureOnly: true, // synthetic rotation fee quote without fiat rate
    title: 'Wallet: disable backup and update phrase (fee without fiat)',
    open: () => openBackupDisableState({fiat: NO_FIAT})
  },
  {
    id: 'wallet/backup/disableRequiredBalance',
    fixtureOnly: true, // synthetic low balance against rotation fee quote
    title: 'Wallet: disable backup requires higher balance',
    open: () => openBackupDisableState({fiat: SANDBOX_FIAT, balance: '1000000', fee: '50000000', press: true})
  },
  {
    id: 'wallet/backup/disableRequiredBalanceNoFiat',
    fixtureOnly: true, // synthetic low balance against rotation fee quote without fiat rate
    title: 'Wallet: disable backup requires higher balance (without fiat)',
    open: () => openBackupDisableState({fiat: NO_FIAT, balance: '1000000', fee: '50000000', press: true})
  },
  ...([
    ['phrase', 'Wallet: 2FA password to reveal recovery phrase', 'Wallet.Phrase.PasswordText'],
    ['replace', 'Wallet: 2FA password to replace wallet', 'Wallet.Replace.PasswordText']
  ] as const).map(([name, title, descriptionLangKey]) => ({
    id: `wallet/password/${name}`,
    title,
    fixtureOnly: true,
    managers: {
      passwordManager: {getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: ''})}
    },
    open: async() => {
      const {passwordPopup} = await import('@components/popups/password');
      void passwordPopup({
        titleLangKey: 'TwoStepVerification',
        descriptionLangKey,
        button: {langKey: 'WalletContinue'},
        callback: () => new Promise(() => {})
      }).catch(noop);
    }
  }))
]);

if(import.meta.hot) import.meta.hot.accept();
