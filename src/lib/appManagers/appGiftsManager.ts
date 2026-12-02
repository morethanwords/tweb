import bigInt from 'big-integer';
import {InputCheckPasswordSRP, InputPeer, InputSavedStarGift, Message, MessageAction, PaymentsGetSavedStarGifts, PremiumGiftCodeOption, SavedStarGift, StarGift, StarGiftAttribute, StarGiftAttributeId, StarGiftUpgradePrice, StarsAmount, WebPageAttribute} from '@layer';
import {STARS_CURRENCY} from '@appManagers/constants';
import {MyDocument} from '@appManagers/appDocsManager';
import {AppManager} from '@appManagers/manager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getStarGiftChannelPeerId from '@appManagers/utils/gifts/getStarGiftChannelPeerId';
import {nanotonToJsNumber} from '@helpers/nanoton';
import {inputStarGiftEquals} from '@appManagers/utils/gifts/inputStarGiftEquals';
import getUniqueGiftAttributes from '@appManagers/utils/gifts/getUniqueGiftAttributes';
import {randomLong} from '@helpers/random';
import createSerializedQueue, {SerializedQueue} from '@helpers/createSerializedQueue';
import noop from '@helpers/noop';

/** A peer's settings of its gifts that a screen shows before the server takes them (`write`) */
type GiftsSetting = 'notifications' | 'collectionsOrder';

export interface MyStarGift {
  type: 'stargift',
  raw: StarGift,
  sticker: MyDocument,
  isIncoming?: boolean,
  isConverted?: boolean,
  isUpgraded?: boolean,
  isUpgradedBySender?: boolean,
  isResale?: boolean,
  isWearing?: boolean,
  resellPriceStars?: Long,
  resellPriceTon?: Long,
  resellOnlyTon?: boolean,
  collectibleAttributes?: {
    model: StarGiftAttribute.starGiftAttributeModel,
    backdrop: StarGiftAttribute.starGiftAttributeBackdrop,
    pattern: StarGiftAttribute.starGiftAttributePattern,
    original?: StarGiftAttribute.starGiftAttributeOriginalDetails
  },
  ownerId?: PeerId,
  input?: InputSavedStarGift,
  saved?: SavedStarGift,
}

export interface MyPremiumGiftOption {
  type: 'premium'
  months: 3 | 6 | 12
  discountPercent: number
  price: Long
  currency: string
  priceStars?: Long
  raw: PremiumGiftCodeOption
}

export interface StarGiftUpgradePreview {
  models: StarGiftAttribute.starGiftAttributeModel[],
  backdrops: StarGiftAttribute.starGiftAttributeBackdrop[],
  patterns: StarGiftAttribute.starGiftAttributePattern[],
  prices: StarGiftUpgradePrice[],
  next_prices: StarGiftUpgradePrice[]
}

function mapPremiumOptions(premiumOptions: PremiumGiftCodeOption.premiumGiftCodeOption[]) {
  const map: Map<MyPremiumGiftOption['months'], MyPremiumGiftOption> = new Map();
  for(const option of premiumOptions) {
    if(option.users !== 1) continue;
    if(option.months !== 3 && option.months !== 6 && option.months !== 12) continue;

    if(map.has(option.months)) {
      const oldOption = map.get(option.months);
      if(oldOption.currency === STARS_CURRENCY) {
        oldOption.priceStars = oldOption.price;
        oldOption.price = option.amount;
        oldOption.currency = option.currency;
        oldOption.raw = option;
      } else if(option.currency === STARS_CURRENCY) {
        oldOption.priceStars = option.amount;
      }
      continue;
    }

    map.set(option.months, {
      type: 'premium',
      months: option.months,
      price: option.amount,
      currency: option.currency,
      discountPercent: 0,
      raw: option
    });
  }

  const threePrice = bigInt(map.get(3).price as number);
  const calcDiscount = (option: MyPremiumGiftOption, mul: number) => {
    const optionPrice = option.price;
    const rawPrice = threePrice.multiply(mul);

    if(rawPrice.lt(optionPrice)) return;
    option.discountPercent = rawPrice.subtract(optionPrice).toJSNumber() / rawPrice.toJSNumber() * 100;
  }

  calcDiscount(map.get(6), 2);
  calcDiscount(map.get(12), 4);

  return [
    map.get(3),
    map.get(6),
    map.get(12)
  ];
}

export default class AppGiftsManager extends AppManager {
  private cachedStarGiftOptions?: MyStarGift[];
  private cachedStarGiftOptionsHash = 0;
  private wearingGiftSlug?: string | null;
  /** a peer's settings of its gifts the screens show before the server takes them, by `${setting}_${peerId}` (`write`) */
  private writeQueues = new Map<string, SerializedQueue>();
  /** how many of those writes have been answered, by the same key (`getReadKey`) */
  private writeRevisions = new Map<string, number>();

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updateNewMessage: ({message}) => {
        if(message._ !== 'messageService') return;
        const action = message.action;

        switch(action._) {
          case 'messageActionStarGift':
            this.rootScope.dispatchEvent('star_gift_list_update', {peerId: getPeerId(message.peer_id)});
            break;

          case 'messageActionStarGiftUnique': {
            const peerId = getPeerId(message.peer_id);
            this.rootScope.dispatchEvent('star_gift_list_update', {peerId});
            if(action.pFlags.transferred && message.pFlags.out || action.resale_amount || action.pFlags.from_offer) {
              this.rootScope.dispatchEvent('star_gift_list_update', {peerId: this.rootScope.myId});
            }
            if(action._ === 'messageActionStarGiftUnique' && action.pFlags.upgrade) {
              this.wrapGiftFromMessage(message).then(gift => {
                this.rootScope.dispatchEvent('star_gift_upgrade', {
                  gift,
                  savedId: action.saved_id,
                  fromMsgId: message.reply_to?._ === 'messageReplyHeader' ? message.reply_to.reply_to_msg_id : undefined
                });
              })
            }
            break;
          }
        }
      },
      updateUserEmojiStatus: (upd) => {
        if(upd.user_id !== this.rootScope.myId) return;

        if(this.wearingGiftSlug) {
          this.rootScope.dispatchEvent('star_gift_update', {input: {_: 'inputSavedStarGiftSlug', slug: this.wearingGiftSlug}, wearing: false});
        }

        if(upd.emoji_status._ === 'emojiStatusCollectible') {
          this.wearingGiftSlug = upd.emoji_status.slug;
          this.rootScope.dispatchEvent('star_gift_update', {input: {_: 'inputSavedStarGiftSlug', slug: this.wearingGiftSlug}, wearing: true});
        } else {
          this.wearingGiftSlug = null;
        }
      }
    })
  }

  private async ensureHaveWearingGiftSlug() {
    if(this.wearingGiftSlug === undefined) {
      const self = this.appUsersManager.getSelf();
      if(!self) return
      this.wearingGiftSlug = self.emoji_status?._ === 'emojiStatusCollectible' ? self.emoji_status.slug : null;
    };
  }

  public wrapGift(gift: StarGift): MyStarGift {
    if(gift._ === 'starGift') {
      return {
        type: 'stargift',
        raw: gift,
        sticker: this.appDocsManager.saveDoc(gift.sticker)
      };
    } else {
      const {
        model: attrModel,
        backdrop: attrBackdrop,
        pattern: attrPatern,
        original: attrOrig
      } = getUniqueGiftAttributes(gift);
      if(attrModel) attrModel.document = this.appDocsManager.saveDoc(attrModel.document);
      if(attrPatern) attrPatern.document = this.appDocsManager.saveDoc(attrPatern.document);

      let resellPriceStars: Long | undefined;
      let resellPriceTon: Long | undefined;

      if(gift.resell_amount) {
        for(const amount of gift.resell_amount) {
          if(amount._ === 'starsAmount') {
            resellPriceStars = amount.amount;
          } else if(amount._ === 'starsTonAmount') {
            resellPriceTon = amount.amount;
          }
        }
      }

      return {
        type: 'stargift',
        raw: gift,
        sticker: this.appDocsManager.saveDoc(attrModel.document),
        collectibleAttributes: {
          model: attrModel,
          backdrop: attrBackdrop,
          pattern: attrPatern,
          original: attrOrig
        },
        resellPriceStars,
        resellPriceTon,
        resellOnlyTon: gift.pFlags.resale_ton_only,
        ownerId: getPeerId(gift.owner_id),
        input: {_:'inputSavedStarGiftSlug', slug: gift.slug},
        isWearing: gift.slug === this.wearingGiftSlug
      };
    }
  }

  public async wrapGiftFromMessage(message: Message.messageService): Promise<MyStarGift> {
    const action = message.action as MessageAction.messageActionStarGift | MessageAction.messageActionStarGiftUnique;
    const gift = action.gift;
    const baseWrap = this.wrapGift(action.gift);

    // * a gift to a channel, told to its admin in the chat with Telegram: the action names the sender, the channel and
    // * the gift's place among the channel's (tdesktop: channelFrom, channelSavedId). It is the channel's gift, as the
    // * channel's profile lists it - never the user's, nor one from the chat the notice sits in
    const channelPeerId = getStarGiftChannelPeerId(action);
    const isChannelGift = !!channelPeerId;
    const isIncomingGift = isChannelGift ? false :
      action._ === 'messageActionStarGiftUnique' && action.pFlags.upgrade ? !!message.pFlags.out : !message.pFlags.out;

    const saved: SavedStarGift.savedStarGift = {
      _: 'savedStarGift',
      pFlags: {
        unsaved: action.pFlags.saved ? undefined : true,
        can_upgrade: action._ === 'messageActionStarGift' ? action.pFlags.can_upgrade : undefined,
        refunded: action.pFlags.refunded,
        // layer 229: the buyer of a resold gift chose not to show their name
        name_hidden: action._ === 'messageActionStarGiftUnique' && action.pFlags.name_hidden ? true : undefined
      },
      from_id: isChannelGift ? action.from_id :
        isIncomingGift ? message.peer_id : {_: 'peerUser', user_id: this.rootScope.myId},
      // * a date of the server's, as the saved gifts' list has it: the message's is moved into the device's time
      date: this.timeManager.toServerTime(message.date),
      gift,
      // layer 229 lets a resale carry its own message; otherwise the gift's original one stands
      message: action._ === 'messageActionStarGift' ?
        action.message :
        (action.message || baseWrap.collectibleAttributes.original?.message),
      msg_id: action._ === 'messageActionStarGift' && action.pFlags.prepaid_upgrade ? action.gift_msg_id : message.id,
      convert_stars: gift._ === 'starGift' ? gift.convert_stars : undefined,
      upgrade_stars: gift._ === 'starGift' ? gift.upgrade_stars : undefined,
      transfer_stars: action._ === 'messageActionStarGiftUnique' ? action.transfer_stars : undefined,
      saved_id: action.saved_id,
      can_transfer_at: action._ === 'messageActionStarGiftUnique' ? action.can_transfer_at : undefined,
      can_resell_at: action._ === 'messageActionStarGiftUnique' ? action.can_resell_at : undefined,
      drop_original_details_stars: action._ === 'messageActionStarGiftUnique' ? action.drop_original_details_stars : undefined,
      prepaid_upgrade_hash: action._ === 'messageActionStarGift' ? action.prepaid_upgrade_hash : undefined
    };

    if(!baseWrap.ownerId) {
      baseWrap.ownerId = isChannelGift ? channelPeerId : isIncomingGift ? this.rootScope.myId : message.peerId;
    }

    return {
      ...baseWrap,
      isIncoming: isIncomingGift,
      isConverted: action._ === 'messageActionStarGift' && Boolean(action.pFlags.converted),
      isUpgraded: action._ === 'messageActionStarGiftUnique' || Boolean(action.pFlags.upgraded),
      isUpgradedBySender: action._ === 'messageActionStarGift' && action.upgrade_stars !== undefined,
      saved,
      input: isChannelGift ? (action.saved_id !== undefined ?
        this.makeChatGiftInput(this.appPeersManager.getInputPeerById(channelPeerId), action.saved_id) :
        undefined) : {
        _: 'inputSavedStarGiftUser',
        msg_id: saved.msg_id
      }
    };
  }

  // * a gift kept by a channel (or a group), as its profile lists it
  private makeChatGiftInput(peer: InputPeer, savedId: string | number): InputSavedStarGift.inputSavedStarGiftChat {
    return {_: 'inputSavedStarGiftChat', peer, saved_id: savedId};
  }

  public async wrapGiftFromWebPage(attr: WebPageAttribute.webPageAttributeUniqueStarGift) {
    return this.wrapGift(attr.gift);
  }

  public async getPinnedGifts(peerId: PeerId) {
    const res = await this.getProfileGifts({
      peerId,
      limit: (await this.apiManager.getAppConfig()).stargifts_pinned_to_top_limit
    });

    return res.gifts;
  }

  private pinnedGiftsByPeer = new Map<PeerId, InputSavedStarGift[]>();
  public async getProfileGifts(params: {
    peerId: PeerId,
    offset?: string,
    limit?: number,
    sort?: 'date' | 'value',
    unlimited?: boolean,
    limited?: boolean,
    upgradable?: boolean,
    unique?: boolean,
    displayed?: boolean,
    hidden?: boolean,
    withCollections?: boolean
    collectionId?: number
  }) {
    // * the settings a page carries as the server has them once their writes on the way are answered
    await this.afterWrites(params.peerId, params.withCollections ? ['notifications', 'collectionsOrder'] : ['notifications']);
    if(params.peerId === this.rootScope.myId) {
      await this.ensureHaveWearingGiftSlug();
    }

    const isUser = params.peerId.isUser();
    const inputPeer = this.appPeersManager.getInputPeerById(params.peerId)
    const collectionsPromise = params.withCollections ? this.requestCollections(params.peerId) : null
    const apiParams: PaymentsGetSavedStarGifts = {
      peer: inputPeer,
      offset: params.offset ?? '',
      limit: params.limit ?? 50,
      sort_by_value: params.sort === 'value',
      exclude_unlimited: params.unlimited === false,
      exclude_unupgradable: params.limited === false,
      exclude_upgradable: params.upgradable === false,
      exclude_unique: params.unique === false,
      exclude_saved: params.displayed === false,
      exclude_unsaved: params.hidden === false,
      collection_id: params.collectionId
    };
    const res = await this.apiManager.invokeApiSingleProcess({
      method: 'payments.getSavedStarGifts',
      params: apiParams,
      options: {cacheKey: this.getReadKey(params.peerId, 'notifications', JSON.stringify(apiParams))}
    });

    this.appPeersManager.saveApiPeers(res);

    const wrapped: MyStarGift[] = [];
    for(const it of res.gifts) {
      wrapped.push({
        ...this.wrapGift(it.gift),
        ownerId: params.peerId,
        input: isUser ? {
          _: 'inputSavedStarGiftUser',
          msg_id: it.msg_id
        } : this.makeChatGiftInput(inputPeer, it.saved_id),
        isIncoming: params.peerId.isUser() && this.rootScope.myId === params.peerId,
        saved: it
      });
    }

    const collections = collectionsPromise ? await collectionsPromise : undefined;

    if(!params.offset) {
      this.pinnedGiftsByPeer.set(params.peerId, wrapped.filter((it) => it.saved?.pFlags.pinned_to_top).map((it) => it.input));
    }

    return {
      next: res.next_offset,
      gifts: wrapped,
      count: res.count,
      collections,
      // * only for a channel whose gifts the user can manage: whether a message comes for each new one
      chatNotificationsEnabled: res.chat_notifications_enabled
    };
  }

  private requestCollections(peerId: PeerId) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'payments.getStarGiftCollections',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        hash: 0
      },
      options: {cacheKey: this.getReadKey(peerId, 'collectionsOrder', `${peerId}`)},
      processResult: (res) => {
        if(res._ !== 'payments.starGiftCollections') {
          return;
        }

        for(const it of res.collections) {
          if(it.icon) this.appDocsManager.saveDoc(it.icon);
        }

        return res.collections;
      }
    });
  }

  /**
   * The writes of one of a peer's settings reach the server one after another, whichever screen made them (a
   * profile closed and opened again makes another): a retried older one cannot land after a newer one
   */
  private write<T>(peerId: PeerId, setting: GiftsSetting, send: () => Promise<T>) {
    const key = `${setting}_${peerId}`;
    let queue = this.writeQueues.get(key);
    if(!queue) {
      this.writeQueues.set(key, queue = createSerializedQueue());
    }

    return queue.enqueue(() => send().finally(() => {
      this.writeRevisions.set(key, (this.writeRevisions.get(key) ?? 0) + 1);
    }));
  }

  /**
   * The `cacheKey` of a read that carries the setting: asked after one of its writes has been answered, the read
   * never joins one asked before - whose answer may be from before the write
   */
  private getReadKey(peerId: PeerId, setting: GiftsSetting, key: string) {
    return `${key}_${this.writeRevisions.get(`${setting}_${peerId}`) ?? 0}`;
  }

  /** Waits for the writes of these settings already on their way: a read after it has them as the server does */
  private afterWrites(peerId: PeerId, settings: GiftsSetting[]) {
    return Promise.all(settings.map((setting) => this.writeQueues.get(`${setting}_${peerId}`)?.enqueue(noop)));
  }

  public toggleChatGiftNotifications(peerId: PeerId, enabled: boolean) {
    return this.write(peerId, 'notifications', () => this.apiManager.invokeApi('payments.toggleChatStarGiftNotifications', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      enabled
    }));
  }

  /** Whether a message comes for each new gift of a channel, as `getProfileGifts` says it, read alone */
  public async getChatGiftNotifications(peerId: PeerId) {
    await this.afterWrites(peerId, ['notifications']);
    return this.apiManager.invokeApiSingleProcess({
      method: 'payments.getSavedStarGifts',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        offset: '',
        limit: 1
      },
      // * of its own: a page's answer is not this one's
      options: {cacheKey: this.getReadKey(peerId, 'notifications', `notifications_${peerId}`)},
      processResult: (res) => {
        this.appPeersManager.saveApiPeers(res);
        return res.chat_notifications_enabled;
      }
    });
  }

  public checkCanSendGift(giftId: Long) {
    return this.apiManager.invokeApi('payments.checkCanSendGift', {
      gift_id: giftId
    });
  }

  // * layer 232 takes a temporary password made of the 2FA one
  public async getGiftWithdrawalUrl(stargift: InputSavedStarGift, password: InputCheckPasswordSRP) {
    const {tmp_password} = await this.passwordManager.getTmpPassword(password, 60);
    return this.apiManager.invokeApi('payments.getStarGiftWithdrawalUrl', {stargift, tmp_password});
  }

  public async getStarGiftOptions(): Promise<MyStarGift[]> {
    const res = await this.apiManager.invokeApiSingleProcess({
      method: 'payments.getStarGifts',
      params: {hash: this.cachedStarGiftOptionsHash}
    });

    if(res._ === 'payments.starGiftsNotModified') {
      return this.cachedStarGiftOptions;
    }

    this.cachedStarGiftOptionsHash = res.hash;

    const options: MyStarGift[] = [];
    for(const it of res.gifts) {
      const gift = this.wrapGift(it);
      const isResale = gift.raw._ === 'starGift' && !!gift.raw.availability_resale;
      if(isResale) {
        if(!!(gift.raw as StarGift.starGift).availability_remains) {
          options.push(gift);
          options.push({...gift, isResale})
        } else {
          gift.isResale = true;
          options.push(gift);
        }
      } else {
        options.push(gift);
      }
    }

    return this.cachedStarGiftOptions = options;
  }

  // * The two below are shown once the server has taken them, as tdesktop shows them (ToggleStarGiftSaved,
  // * ConvertStarGift): shown before and refused, the gift stayed as it was shown, not as it is - and taking it back
  // * would have to guess what it is (another screen or tab may have changed it meanwhile)
  public async toggleGiftHidden(gift: InputSavedStarGift, hidden: boolean) {
    await this.apiManager.invokeApiSingle('payments.saveStarGift', {
      stargift: gift,
      unsave: hidden
    });
    this.rootScope.dispatchEvent('star_gift_update', {input: gift, unsaved: hidden});
  }

  public async convertGift(gift: InputSavedStarGift) {
    await this.apiManager.invokeApiSingle('payments.convertStarGift', {
      stargift: gift
    });
    this.rootScope.dispatchEvent('star_gift_update', {input: gift, converted: true});

    // * the server does not edit the gift's message, so it is marked here for its bubble to say so
    if(gift._ !== 'inputSavedStarGiftUser') return;
    const mid = this.appMessagesIdsManager.generateMessageId(gift.msg_id);
    const message = this.appMessagesManager.getMessageById(mid) as Message.messageService;
    if(message?._ !== 'messageService' || message.action._ !== 'messageActionStarGift') return;

    const storage = this.appMessagesManager.getHistoryMessagesStorage(message.peerId);
    this.appMessagesManager.modifyMessage(message, (message) => {
      (message.action as MessageAction.messageActionStarGift).pFlags.converted = true;
    }, storage);

    this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId: message.peerId,
      mid: message.mid,
      message
    });
  }

  public async getPremiumGiftOptions(): Promise<MyPremiumGiftOption[]> {
    const res = await this.apiManager.invokeApiCacheable('payments.getPremiumGiftCodeOptions');
    return mapPremiumOptions(res);
  }

  private wrapAttributeList(attrs: StarGiftAttribute[]) {
    const models: StarGiftAttribute.starGiftAttributeModel[] = [];
    const backdrops: StarGiftAttribute.starGiftAttributeBackdrop[] = [];
    const patterns: StarGiftAttribute.starGiftAttributePattern[] = [];

    for(const attribute of attrs) {
      switch(attribute._) {
        case 'starGiftAttributeModel': {
          attribute.document = this.appDocsManager.saveDoc(attribute.document);
          models.push(attribute);
          break;
        }

        case 'starGiftAttributeBackdrop': {
          backdrops.push(attribute);
          break;
        }

        case 'starGiftAttributePattern': {
          attribute.document = this.appDocsManager.saveDoc(attribute.document);
          patterns.push(attribute);
          break;
        }
      }
    }

    return {
      models,
      backdrops,
      patterns
    };
  }

  public async getUpgradePreview(giftId: Long): Promise<StarGiftUpgradePreview> {
    const res = await this.apiManager.invokeApiSingle('payments.getStarGiftUpgradePreview', {
      gift_id: giftId
    });

    return {
      ...this.wrapAttributeList(res.sample_attributes),
      prices: res.prices.sort((a, b) => a.date - b.date),
      next_prices: res.next_prices.sort((a, b) => a.date - b.date)
    };
  }

  public async getGiftBySlug(slug: string) {
    const [result, savedResult] = await Promise.all([
      this.apiManager.invokeApiSingle('payments.getUniqueStarGift', {slug}),
      this.apiManager.invokeApiSingle('payments.getSavedStarGift', {
        stargift: [{_: 'inputSavedStarGiftSlug', slug}]
      }).catch((): null => null)
    ]);

    // * the owner (or host) can be a channel, so the chats matter as much as the users
    this.appPeersManager.saveApiPeers(result);

    const ret = this.wrapGift(result.gift);
    if(savedResult) {
      this.appPeersManager.saveApiPeers(savedResult);
      // * a saved gift is there only when the gift is among the user's own
      const saved = savedResult.gifts[0];
      if(saved) {
        ret.saved = saved;
        if(ret.raw._ === 'starGiftUnique' && !ret.raw.owner_id) {
          ret.raw.owner_id = {_: 'peerUser', user_id: this.rootScope.myId};
        }
      }
    }

    return ret;
  }

  public async getSavedGiftBySlug(slug: string) {
    const res = await this.apiManager.invokeApiSingle('payments.getSavedStarGift', {
      stargift: [{_: 'inputSavedStarGiftSlug', slug}]
    }).catch((): null => null);
    return res?.gifts[0];
  }

  public async togglePinnedGift(gift: InputSavedStarGift, peerId: PeerId) {
    const pinned = (this.pinnedGiftsByPeer.get(peerId) ?? []).slice();
    const idx = pinned.findIndex((it) => inputStarGiftEquals(it, gift));
    if(idx !== -1) {
      pinned.splice(idx, 1);
    } else {
      pinned.push(gift);
    }

    await this.apiManager.invokeApiSingle('payments.toggleStarGiftsPinnedToTop', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      stargift: pinned
    });
    this.pinnedGiftsByPeer.set(peerId, pinned);
    this.rootScope.dispatchEvent('pinned_stargifts', {peerId, gifts: pinned});
  }

  public upgradeStarGift(input: InputSavedStarGift, keepDetails: boolean) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'payments.upgradeStarGift',
      params: {
        stargift: input,
        keep_original_details: keepDetails
      }
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public transferStarGift(input: InputSavedStarGift, toId: PeerId, fromId?: PeerId) {
    return this.apiManager.invokeApiSingle('payments.transferStarGift', {
      stargift: input,
      to_id: this.appPeersManager.getInputPeerById(toId)
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);

      if(fromId !== undefined) {
        this.rootScope.dispatchEvent('star_gift_list_update', {peerId: fromId});
      }
      this.rootScope.dispatchEvent('star_gift_list_update', {peerId: toId});
    });
  }

  public async getResaleOptions(params: {
    giftId: Long,
    sort?: 'price' | 'date' | 'num',
    filters?: StarGiftAttributeId[]
    attributesHash: Long,
    offset?: string,
  }) {
    const res = await this.apiManager.invokeApi('payments.getResaleStarGifts', {
      gift_id: params.giftId,
      sort_by_num: params.sort === 'num',
      sort_by_price: params.sort === 'price',
      attributes: params.filters,
      attributes_hash: params.attributesHash,
      offset: params.offset,
      limit: 51 // divisible by 3 for even grid
    })

    this.appPeersManager.saveApiPeers(res);

    const wrappedGifts: MyStarGift[] = res.gifts.map((it) => this.wrapGift(it));
    const ownedGifts = wrappedGifts.filter((it) => getPeerId((it.raw as StarGift.starGiftUnique).owner_id) === this.rootScope.myId);
    if(ownedGifts.length > 0) {
      const savedGifts = await this.apiManager.invokeApiSingle('payments.getSavedStarGift', {
        stargift: ownedGifts.map((it) => it.input)
      }).catch((): null => null)
      if(savedGifts) {
        this.appPeersManager.saveApiPeers(savedGifts);
        for(const it of ownedGifts) {
          const {slug} = it.raw as StarGift.starGiftUnique;
          const savedGift = savedGifts.gifts.find((saved) => (saved.gift as StarGift.starGiftUnique).slug === slug);
          if(savedGift) {
            it.saved = savedGift;
          }
        }
      }
    }

    return {
      items: wrappedGifts,
      next: res.next_offset,
      count: res.count,
      counters: res.counters,
      attributes: res.attributes ? this.wrapAttributeList(res.attributes) : undefined,
      attributesHash: res.attributes_hash
    }
  }

  public async updateResalePrice(gift: InputSavedStarGift, price: StarsAmount | null) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'payments.updateStarGiftPrice',
      params: {
        stargift: gift,
        resell_amount: price ?? {
          _: 'starsAmount',
          amount: 0,
          nanos: 0
        }
      },
      processResult: async(updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
        const prices = price ? [price] : [];

        if(price?._ === 'starsTonAmount') {
          // need price in stars. we cant refetch the gift directly so estimate it based on rates

          const appConfig = await this.apiManager.getAppConfig();
          const usd = nanotonToJsNumber(price.amount) * appConfig.ton_usd_rate;
          const stars = usd / (appConfig.stars_usd_sell_rate_x1000 / 100) * 1000;
          prices.push({
            _: 'starsAmount',
            amount: Math.round(stars),
            nanos: 0
          });
        }

        this.rootScope.dispatchEvent('star_gift_update', {input: gift, resalePrice: prices});
      }
    })
  }

  public async getGiftValue(slug: string) {
    const res = await this.apiManager.invokeApiSingle('payments.getUniqueStarGiftValueInfo', {
      slug
    });

    return res;
  }

  public async getFloorPrice(giftName: string) {
    return (this.cachedStarGiftOptions?.find(option => option.raw._ === 'starGift' && option.raw.title === giftName)?.raw as StarGift.starGift)?.resell_min_stars;
  }

  public async updateCollection(options: {
    peerId: PeerId,
    collectionId: number,
    add?: InputSavedStarGift[],
    delete?: InputSavedStarGift[],
    title?: string,
  }) {
    // optimistically update collection_id on affected gifts
    for(const input of options.add ?? []) {
      this.rootScope.dispatchEvent('star_gift_update', {input, addCollectionId: options.collectionId});
    }
    for(const input of options.delete ?? []) {
      this.rootScope.dispatchEvent('star_gift_update', {input, removeCollectionId: options.collectionId});
    }

    try {
      const res = await this.apiManager.invokeApiSingle('payments.updateStarGiftCollection', {
        peer: this.appPeersManager.getInputPeerById(options.peerId),
        collection_id: options.collectionId,
        add_stargift: options.add?.length ? options.add : undefined,
        delete_stargift: options.delete?.length ? options.delete : undefined,
        title: options.title
      });

      if(res.icon) this.appDocsManager.saveDoc(res.icon);

      return res;
    } catch(err) {
      // revert optimistic updates
      for(const input of options.add ?? []) {
        this.rootScope.dispatchEvent('star_gift_update', {input, removeCollectionId: options.collectionId});
      }
      for(const input of options.delete ?? []) {
        this.rootScope.dispatchEvent('star_gift_update', {input, addCollectionId: options.collectionId});
      }
      throw err;
    }
  }

  public createCollection(peerId: PeerId, title: string) {
    return this.apiManager.invokeApi('payments.createStarGiftCollection', {
      title,
      peer: this.appPeersManager.getInputPeerById(peerId),
      stargift: []
    });
  }

  public deleteCollection(peerId: PeerId, collectionId: number) {
    return this.apiManager.invokeApi('payments.deleteStarGiftCollection', {
      collection_id: collectionId,
      peer: this.appPeersManager.getInputPeerById(peerId)
    });
  }

  /** `order` is every collection's id, in the order they are to be shown */
  public reorderCollections(peerId: PeerId, order: number[]) {
    return this.write(peerId, 'collectionsOrder', () => this.apiManager.invokeApi('payments.reorderStarGiftCollections', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      order
    }));
  }

  /** A peer's collections in the order the server keeps, once the writes of that order on their way are answered */
  public async getCollections(peerId: PeerId) {
    await this.afterWrites(peerId, ['collectionsOrder']);
    return this.requestCollections(peerId);
  }

  public async resolveGiftOffer(msgId: number, action: 'accept' | 'reject') {
    await this.apiManager.invokeApiSingleProcess({
      method: 'payments.resolveStarGiftOffer',
      params: {
        offer_msg_id: msgId,
        decline: action === 'reject'
      },
      processResult: async(updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates)
      }
    });
  }

  public async createGiftOffer(options: {
    peerId: PeerId,
    slug: string
    amount: StarsAmount
    duration: number
  }) {
    await this.apiManager.invokeApiSingleProcess({
      method: 'payments.sendStarGiftOffer',
      params: {
        peer: this.appPeersManager.getInputPeerById(options.peerId),
        slug: options.slug,
        price: options.amount,
        duration: options.duration,
        random_id: randomLong()
      },
      processResult: async(updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates)
      }
    });
  }
}
