import type {PeerAvailableReactions} from '@appManagers/appReactionsManager';
import Button from '@components/button';
import Modes from '@config/modes';
import {attachPickerGrid} from '@helpers/dom/attachListNavigation';
import focusInput from '@helpers/dom/focusInput';
import {getMovedFocusOptions, isFocusWithinOrLost} from '@helpers/dom/focusTrap';
import {isKeyOfFocusedControl, keepsKeyFromComposer} from '@helpers/dom/isKeyboardControl';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {IS_MOBILE, IS_SAFARI} from '@environment/userAgent';
import filterUnique from '@helpers/array/filterUnique';
import assumeType from '@helpers/assumeType';
import callbackifyAll from '@helpers/callbackifyAll';
import deferredPromise from '@helpers/cancellablePromise';
import cancelEvent from '@helpers/dom/cancelEvent';
import cloneDOMRect from '@helpers/dom/cloneDOMRect';
import bindDisposablePicker from '@components/emoticonsDropdown/bindDisposablePicker';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import ListenerSetter from '@helpers/listenerSetter';
import liteMode from '@helpers/liteMode';
import {Middleware, getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {fastRaf} from '@helpers/schedulers';
import {Message, AvailableReaction, Reaction, AvailableEffect, EmojiGroup} from '@layer';
import {ReadingManagers} from '@lib/managers';
import apiManagerProxy from '@lib/apiManagerProxy';
import lottieLoader from '@lib/lottie/lottieLoader';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import rootScope from '@lib/rootScope';
import {stashFlightSource, warmUpGenericEffectAssets, warmUpReactionEffect} from '@components/chat/reaction';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import ButtonIcon from '@components/buttonIcon';
import {EmoticonsDropdown} from '@components/emoticonsDropdown';
import EmojiTab from '@components/emoticonsDropdown/tabs/emoji';
import wrapSticker from '@components/wrappers/sticker';
import {i18n} from '@lib/langPack';
import anchorCallback from '@helpers/dom/anchorCallback';
import contextMenuController from '@helpers/contextMenuController';
import {getMenuMountTarget} from '@helpers/positionMenu';
import callbackify from '@helpers/callbackify';
import partition from '@helpers/array/partition';
import getReactionDocId from '@appManagers/utils/reactions/getReactionDocId';
import docIdToReaction from '@appManagers/utils/reactions/docIdToReaction';
import createEmojiReaction from '@appManagers/utils/reactions/createEmojiReaction';
import {StarsStar} from '@components/stars/starsAmount';
import {cleanEmoji} from '@lib/richTextProcessor/fixEmoji';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const REACTIONS_CLASS_NAME = 'btn-menu-reactions';
const REACTION_CLASS_NAME = REACTIONS_CLASS_NAME + '-reaction';

const REACTIONS_MAX_LENGTH = 7;
const REACTION_SIZE = 28;
const PADDING = 6;
export const REACTION_CONTAINER_SIZE = REACTION_SIZE + PADDING * 2;

const CAN_USE_TRANSFORM = !IS_SAFARI;
const SCALE_ON_HOVER = CAN_USE_TRANSFORM && false;

type ChatReactionsMenuPlayers = {
  select?: LottiePlayer,
  appear?: LottiePlayer,
  selectWrapper?: HTMLElement,
  appearWrapper: HTMLElement,
  reaction: Reaction
};
export class ChatReactionsMenu {
  public widthContainer: HTMLElement;
  public container: HTMLElement;
  private reactionsMap: Map<HTMLElement, ChatReactionsMenuPlayers>;
  private animationGroup: AnimationItemGroup;
  private middlewareHelper: ReturnType<typeof getMiddleware>;
  private managers: ReadingManagers;
  private onFinish: (reaction?: Reaction | Promise<Reaction | undefined>) => void;
  private onPick?: (reaction: Reaction, source: HTMLElement) => void;
  private listenerSetter: ListenerSetter;
  private size: number;
  private openSide: 'top' | 'bottom';
  private getOpenPosition: (hasMenu: boolean) => DOMRectEditable;
  private noMoreButton?: boolean;
  private isTags?: boolean;
  private isEffects?: boolean;
  private night?: boolean;
  private takesFocus?: boolean;
  private reactions: Reaction[];
  private availableReactions: AvailableReaction[];
  private noPacks: boolean;
  private noSearch: boolean;
  public freeCustomEmoji: Set<DocId>;
  public inited: boolean;
  public rendered: Promise<unknown>;
  private expanded?: EmoticonsDropdown;

  constructor(options: {
    managers: ReadingManagers,
    type: 'horizontal' | 'vertical',
    middleware: Middleware,
    onFinish: ChatReactionsMenu['onFinish'],
    onPick?: ChatReactionsMenu['onPick'],
    size?: ChatReactionsMenu['size'],
    openSide?: ChatReactionsMenu['openSide'],
    getOpenPosition?: ChatReactionsMenu['getOpenPosition'],
    noMoreButton?: boolean,
    isTags?: boolean,
    isEffects?: boolean,
    description?: HTMLElement,
    night?: boolean,
    /** For a strip over a field with the focus: the full list takes it, for what is typed over the list to go to its search, not to the field */
    takesFocus?: boolean
  }) {
    this.managers = options.managers;
    this.middlewareHelper = options.middleware ? options.middleware.create() : getMiddleware();
    this.onFinish = options.onFinish;
    this.onPick = options.onPick;
    this.listenerSetter = new ListenerSetter();
    this.size = options.size ?? REACTION_SIZE;
    this.openSide = options.openSide ?? 'bottom';
    this.getOpenPosition = options.getOpenPosition ?? this.getOpenPositionOverStrip;
    this.noMoreButton = options.noMoreButton;
    this.isTags = options.isTags;
    this.isEffects = options.isEffects;
    this.night = options.night;
    this.takesFocus = options.takesFocus;

    this.middlewareHelper.get().onDestroy(() => {
      this.listenerSetter.removeAll();
    });

    const widthContainer = this.widthContainer = document.createElement('div');
    widthContainer.classList.add(
      REACTIONS_CLASS_NAME + '-container',
      REACTIONS_CLASS_NAME + '-container-' + options.type,
      'btn-menu-transition'
    );

    if(this.isTags || this.isEffects || options.description) {
      widthContainer.classList.add(REACTIONS_CLASS_NAME + '-container-' + 'tags');
      const description = options.description || (this.isEffects ? i18n('AddEffectMessageHint') : i18n(
        rootScope.premium ? 'Reactions.Tag.Description' : 'Reactions.Tag.PremiumHint',
        [
          anchorCallback(() => {
            contextMenuController.close();
            hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
          })
        ]
      ));
      description.classList.add(REACTIONS_CLASS_NAME + '-description');
      widthContainer.append(description);
    }

    const reactionsContainer = this.container = document.createElement('div');
    reactionsContainer.classList.add(REACTIONS_CLASS_NAME/* , 'btn-menu-transition' */);
    this.middlewareHelper.get().onDestroy(attachPickerGrid(
      reactionsContainer,
      `.${REACTION_CLASS_NAME}`,
      (element) => element.getAttribute('aria-label') || ''
    ));

    ['big'].forEach((type) => {
      const bubble = document.createElement('div');
      bubble.classList.add(
        REACTIONS_CLASS_NAME + '-bubble',
        REACTIONS_CLASS_NAME + '-bubble-' + type
      );
      widthContainer.append(bubble);
    });

    this.reactionsMap = new Map();
    this.animationGroup = `CHAT-MENU-REACTIONS-${Date.now()}`;
    animationIntersector.setOverrideIdleGroup(this.animationGroup, true);

    if(!IS_TOUCH_SUPPORTED) {
      reactionsContainer.addEventListener('mousemove', this.onMouseMove);
    }

    attachClickEvent(reactionsContainer, (e) => {
      const reactionDiv = findUpClassName(e.target, REACTION_CLASS_NAME);
      if(!reactionDiv) return;

      const players = this.reactionsMap.get(reactionDiv);
      if(!players) return;

      if(!this.isEffects) {
        stashFlightSource(players.reaction, reactionDiv);
      }
      this.onPick?.(players.reaction, reactionDiv);
      this.onFinish(players.reaction);
    }, {listenerSetter: this.listenerSetter});

    widthContainer.append(reactionsContainer);
  }

  private render = async(renderPromises: Promise<any>[], hasMore: boolean) => {
    const middleware = this.middlewareHelper.get();
    await Promise.all(renderPromises);
    if(!middleware()) {
      return;
    }

    if(hasMore && !this.noMoreButton) {
      const moreButton = ButtonIcon(`${this.openSide === 'bottom' ? 'down' : 'up'} ${REACTIONS_CLASS_NAME}-more`, {noRipple: true, ariaLabel: 'MultiAccount.More'});
      this.container.append(moreButton);
      attachClickEvent(
        moreButton,
        this.onMoreClick,
        {listenerSetter: this.listenerSetter}
      );
    }

    const setVisible = () => {
      this.widthContainer.classList.add('is-visible');
    };

    return setVisible;
  };

  private renderReactions(
    {type, reactions}: PeerAvailableReactions,
    availableReactions: AvailableReaction[]
  ) {
    if(availableReactions) {
      this.availableReactions = availableReactions;
      this.freeCustomEmoji = new Set(
        this.availableReactions
        .map((availableReaction) => availableReaction.select_animation.id)
        .concat(this.reactionsToDocIds(reactions))
      );
    }

    const renderPromises = reactions.slice(0, REACTIONS_MAX_LENGTH).map((reaction) => {
      const availableReaction = reaction._ === 'reactionEmoji' ? availableReactions.find((_reaction) => _reaction.reaction === reaction.emoticon) : undefined;
      return this.renderReaction(reaction, availableReaction);
    });

    return this.render(renderPromises, reactions.length > REACTIONS_MAX_LENGTH);
  }

  private renderEffects(availableEffects: AvailableEffect[]) {
    const renderPromises = availableEffects.slice(0, REACTIONS_MAX_LENGTH).map((availableEffect) => {
      return this.renderReaction({_: 'reactionCustomEmoji', document_id: availableEffect.effect_sticker_id});
    });

    return this.render(renderPromises, availableEffects.length > REACTIONS_MAX_LENGTH);
  }

  private async prepareReactions(message?: Message.message | Message.messageService) {
    warmUpGenericEffectAssets(this.managers);

    const middleware = this.middlewareHelper.get();
    const availableReactionsResult = apiManagerProxy.getAvailableReactions();
    const peerAvailableReactionsResult = await this.managers.acknowledged.appReactionsManager.getAvailableReactionsByMessage(message);
    const cached = !(availableReactionsResult instanceof Promise) && peerAvailableReactionsResult.cached;
    const renderPromise = callbackifyAll([
      peerAvailableReactionsResult.result,
      availableReactionsResult
    ], async([peerAvailableReactions, availableReactions]) => {
      if(!middleware()) {
        return;
      }

      if(peerAvailableReactions.type === 'chatReactionsNone' && !peerAvailableReactions.reactions.length) {
        return;
      }

      this.reactions = peerAvailableReactions.reactions;
      // At reactions_uniq_max the message can take no new distinct reaction, so hide the
      // custom-emoji search/packs (like tdesktop/iOS/Android) — the grid is already narrowed
      // to the present kinds; only piling onto those stays possible.
      this.noPacks = this.noSearch = peerAvailableReactions.type !== 'chatReactionsAll' || !!peerAvailableReactions.atUniqCap;
      return this.renderReactions(peerAvailableReactions, availableReactions);
    });

    return [cached, renderPromise] as const;
  }

  private async prepareEffects() {
    const middleware = this.middlewareHelper.get();
    const availableEffects = await this.managers.acknowledged.appReactionsManager.getAvailableEffects();
    const {cached} = availableEffects;
    const renderPromise = callbackify(
      availableEffects.result,
      async(availableEffects) => {
        if(!middleware()) {
          return;
        }

        this.freeCustomEmoji = new Set(
          availableEffects
          .filter((availableEffect) => !availableEffect.pFlags.premium_required)
          .map((availableEffect) => availableEffect.effect_sticker_id)
        );

        this.noPacks = true;

        return this.renderEffects(availableEffects);
      }
    );

    return [cached, renderPromise] as const;
  }

  public async init(message?: Message.message | Message.messageService) {
    let cached: boolean, renderPromise: Promise<(() => void) | undefined>;
    if(this.isEffects) {
      [cached, renderPromise] = await this.prepareEffects();
    } else {
      [cached, renderPromise] = await this.prepareReactions(message);
    }

    this.rendered = renderPromise;
    if(cached) {
      await renderPromise;
    }

    renderPromise.then((callback) => {
      if(!callback) {
        return;
      }

      if(cached) {
        callback();
      } else {
        fastRaf(callback);
      }
    });

    this.inited = true;
  }

  // The expanded picker mounts outside the strip and can outlive it, so the host must close it when it goes away.
  public closeExpanded() {
    this.expanded?.hideAndDestroy();
  }

  private getOpenPositionOverStrip = (hasMenu: boolean) => {
    const newRect = cloneDOMRect(this.container.getBoundingClientRect());
    newRect.left -= 21 / 2;
    newRect.top -= 121 / 2;
    if(!hasMenu) newRect.top += 37;
    return newRect;
  };

  public cleanup() {
    this.middlewareHelper.clean();
    this.reactionsMap.clear();
    animationIntersector.setOverrideIdleGroup(this.animationGroup, false);
    animationIntersector.checkAnimations(true, this.animationGroup, true);
  }

  private reactionToDocId = (reaction: Reaction) => {
    return getReactionDocId(reaction, (emoticon) => {
      const availableReaction = this.availableReactions.find((_reaction) => _reaction.reaction === emoticon);
      return availableReaction?.select_animation.id;
    });
  };

  private reactionsToDocIds = (reactions: Reaction[]) => {
    return reactions.map(this.reactionToDocId).filter((docId): docId is DocId => docId !== undefined);
  };

  private loadTags = () => {
    const reactionsPromise = this.managers.appReactionsManager.getTagReactions()
    .then(this.reactionsToDocIds);
    return [reactionsPromise];
  };

  private loadEffects = () => {
    const reactionsPromise = this.managers.appReactionsManager.getAvailableEffects()
    .then((availableEffects) => {
      return availableEffects.filter((availableEffect) => {
        return !!availableEffect.effect_animation_id;
      }).map((availableEffect) => availableEffect.effect_sticker_id);
    }) as Promise<DocId[]>;
    return [reactionsPromise];
  };

  private loadReactions = () => {
    const topReactionsPromise = Promise.resolve(this.reactions)
    .then(this.reactionsToDocIds);

    const allRecentReactionsPromise = this.managers.appReactionsManager.getRecentReactions()
    .catch((): Reaction[] => [])
    .then(this.reactionsToDocIds);

    const topReactionsSlicedPromise = topReactionsPromise.then((docIds) => this.noPacks ? docIds : docIds.slice(0, 16));

    const recentReactionsPromise = this.noPacks ? undefined : Promise.all([
      topReactionsPromise,
      allRecentReactionsPromise,
      topReactionsSlicedPromise
    ]).then(([topDocIds, recentDocIds, topSlicedDocIds]) => {
      recentDocIds = recentDocIds.filter((docId) => !topSlicedDocIds.includes(docId));
      recentDocIds.push(...topDocIds.slice(16));
      return filterUnique(recentDocIds);
    });

    return recentReactionsPromise ? [topReactionsSlicedPromise, recentReactionsPromise] : [topReactionsSlicedPromise];
  };

  private onMoreClick = (e: MouseEvent) => {
    cancelEvent(e);

    const canShrink = this.noPacks && this.noSearch;

    const emojiTab = new EmojiTab({
      noRegularEmoji: true,
      noPacks: this.noPacks,
      noSearch: this.noSearch,
      managers: this.managers,
      mainSets: this.isTags ? this.loadTags : (this.isEffects ? this.loadEffects : this.loadReactions),
      clearRecent: this.isTags || this.isEffects ? undefined : {
        titleLangKey: 'ClearRecentReactionsAlertTitle',
        descriptionLangKey: 'ClearRecentReactionsAlertMessage',
        clear: (managers) => managers.appReactionsManager.clearRecentReactions().then(() => this.loadReactions()[1] ?? [])
      },
      additionalLocalStickerSet: this.isEffects ? async() => {
        const availableEffects = await this.managers.appReactionsManager.getAvailableEffects();
        return (await this.splitAvailableEffects(availableEffects)).localStickerSet;
      } : undefined,
      onClick: async(emoji) => {
        let getStandardEmoticon: ((docId: DocId) => string | undefined) | undefined;
        if(emoji.docId && emoji.emoji) {
          const availableReactions = await apiManagerProxy.getAvailableReactions();
          getStandardEmoticon = (docId) => availableReactions.find((_reaction) => _reaction.select_animation?.id === docId)?.reaction;
        }

        // * heart can be different, like '❤' and '❤️'
        const reaction: Reaction = emoji.docId ? docIdToReaction(emoji.docId, getStandardEmoticon) : createEmojiReaction(cleanEmoji(emoji.emoji));

        if(!this.isEffects) {
          stashFlightSource(reaction, emoji.element);
        }

        this.onPick?.(reaction, emoji.element);
        deferred.resolve(reaction);
        emoticonsDropdown.hideAndDestroy();
      },
      freeCustomEmoji: this.freeCustomEmoji,
      onReady: () => {
        const element = emoticonsDropdown.getElement();
        if(canShrink) {
          const container = element.querySelector<HTMLElement>('.emoticons-categories-container');
          if(container) {
            element.style.setProperty('--height', container.offsetHeight + 'px');
          }
        }
      },
      searchFetcher: this.isEffects ? async(q) => {
        const availableEffects = await this.managers.appReactionsManager.searchAvailableEffects({q});
        return this.splitAvailableEffects(availableEffects);
      } : async(q) => {
        const emojis = await this.managers.appEmojiManager.prepareAndSearchEmojis({q, limit: Infinity, minChars: 1, addCustom: true});
        return {
          emojis: emojis.filter((emoji) => {
            if(!emoji.docId) {
              if(this.availableReactions) {
                return this.availableReactions.some((availableReaction) => availableReaction.reaction === emoji.emoji);
              }

              return false;
            }

            return true;
          })
        };
      },
      groupFetcher: this.isEffects ? async(emojiGroup) => {
        const availableEffects = await this.managers.appReactionsManager.searchAvailableEffects({emoticon: (emojiGroup as EmojiGroup.emojiGroup).emoticons});
        return this.splitAvailableEffects(availableEffects);
      } : undefined,
      showLocks: this.isEffects
    });

    // * where the strip stands as More is pressed: what waits for the pick may take the strip away meanwhile (a
    // * story's strip gives way to the one over its reply field)
    const openPosition = this.getOpenPosition(!this.noPacks);
    const emoticonsDropdown = new EmoticonsDropdown({
      tabsToRender: [emojiTab],
      // Mount into the active app window's body (a function so it resolves lazily at open time):
      // while the client is popped into a Document PiP window the reactions menu lives there, so a
      // hardcoded main-`document.body` would render this emoji picker into the now-background tab.
      customParentElement: () => getMenuMountTarget(this.container),
      getOpenPosition: () => openPosition
    });

    if(canShrink) {
      emoticonsDropdown.getElement().classList.add('shrink');
    }

    if(this.isEffects) {
      emoticonsDropdown.getElement().classList.add('smaller');
    }

    if(this.night) {
      emoticonsDropdown.getElement().classList.add('night');
      emoticonsDropdown.setTextColor('white');
    }

    const deferred = deferredPromise<Reaction | undefined>();
    this.expanded = emoticonsDropdown;
    this.onFinish(deferred);
    // * on its way out, however it goes: a pick destroys it before it is closed, and the trap, the pick
    // * waited for and the handle to it must not outlive it
    const opener = this.takesFocus ? this.container.ownerDocument.activeElement as HTMLElement : undefined;
    // * where there is no keyboard on the screen to bring up
    const field = IS_TOUCH_SUPPORTED ? undefined : opener;
    bindDisposablePicker(emoticonsDropdown, {
      returnFocusTo: opener,
      onClose: () => {
        if(this.expanded === emoticonsDropdown) this.expanded = undefined;
        deferred.resolve(undefined);
        // * Escape takes the focus away right after this, and the chat's composer takes what is typed with none
        if(field) queueMicrotask(() => {
          if(isFocusWithinOrLost(emoticonsDropdown.getElement())) field.focus();
        });
      }
    });

    if(field) {
      const element = emoticonsDropdown.getElement();
      element.tabIndex = -1;
      emoticonsDropdown.addEventListener('openAfterLayout', () => element.focus(getMovedFocusOptions()), {once: true});
      // * the search is given the focus only for a key: with it, it hides the tabs
      element.addEventListener('keydown', (e) => {
        const input = element.querySelector<HTMLElement>('.emoticons-search-input');
        if(!input || e.target === input || ['Escape', 'Tab'].includes(e.key) || keepsKeyFromComposer(e) || isKeyOfFocusedControl(e)) return;
        // the chat's composer takes what is typed anywhere else
        e.stopPropagation();
        focusInput(input, e);
      });
    }

    emoticonsDropdown.onButtonClick();
  };

  private async splitAvailableEffects(
    availableEffects: AvailableEffect[]
  ): Promise<Required<Awaited<ReturnType<NonNullable<EmojiTab['searchFetcher']>>>>> {
    const [stickers, customEmojis] = partition(availableEffects, (availableEffect) => !availableEffect.effect_animation_id);
    const docIds = stickers.map((availableEffect) => availableEffect.effect_sticker_id);
    const docs = await Promise.all(docIds.map((docId) => this.managers.appDocsManager.getDoc(docId)));
    return {
      emojis: customEmojis.map((availableEffect) => {
        return {
          emoji: '',
          docId: availableEffect.effect_sticker_id
        }
      }),
      localStickerSet: {
        title: 'StickerEffects',
        stickers: docs
      }
    };
  }

  private canUseAnimations() {
    return liteMode.isAvailable('animations') && liteMode.isAvailable('stickers_chat') && !IS_MOBILE;
  }

  private async renderReaction(reaction: Reaction, availableReaction?: AvailableReaction) {
    if(availableReaction) {
      warmUpReactionEffect(availableReaction);
    }

    const reactionDiv = Button(REACTION_CLASS_NAME, {
      noRipple: true,
      ariaLabel: reaction._ === 'reactionPaid' ? 'StarsReactionTitle' : 'Reactions',
      asDiv: !Modes.a11y
    });
    if(availableReaction?.title || reaction._ === 'reactionEmoji') {
      reactionDiv.setAttribute('aria-label', availableReaction?.title || (reaction as Reaction.reactionEmoji).emoticon);
    }

    const scaleContainer = document.createElement('div');
    scaleContainer.setAttribute('aria-hidden', 'true');
    scaleContainer.classList.add(REACTION_CLASS_NAME + '-scale');

    const appearWrapper = document.createElement('div');
    const selectWrapper = this.canUseAnimations() ? document.createElement('div') : undefined;
    appearWrapper.classList.add(REACTION_CLASS_NAME + '-appear');

    if(selectWrapper) {
      selectWrapper.classList.add(REACTION_CLASS_NAME + '-select', 'hide');
    }

    const players: ChatReactionsMenuPlayers = {
      selectWrapper,
      appearWrapper,
      reaction
    };
    this.reactionsMap.set(reactionDiv, players);

    const middleware = this.middlewareHelper.get();

    const hoverScale = IS_TOUCH_SUPPORTED || !SCALE_ON_HOVER ? 1 : 1.25;
    const size = REACTION_SIZE * hoverScale;

    const loadPromises: Promise<any>[] = [];
    const options: {
      width: number,
      height: number,
      skipRatio: number,
      needFadeIn?: boolean,
      withThumb?: boolean,
      group: AnimationItemGroup,
      middleware: Middleware,
      loadPromises?: Promise<any>[]
    } = {
      width: size,
      height: size,
      skipRatio: 1,
      needFadeIn: false,
      withThumb: false,
      group: this.animationGroup,
      middleware,
      loadPromises
    };

    const isPaidReaction = reaction._ === 'reactionPaid';

    this.container.append(reactionDiv);
    if(isPaidReaction && !selectWrapper) {
      appearWrapper.append(StarsStar() as HTMLElement);
    } else if(isPaidReaction && selectWrapper) {
      const promise = lottieLoader.loadAnimationAsAsset({
        container: appearWrapper,
        loop: false,
        autoplay: true,
        width: size,
        height: size,
        skipRatio: 1,
        middleware,
        group: this.animationGroup
      }, 'StarReactionAppear').then((player) => {
        players.appear = player;

        const selectLoadPromise = lottieLoader.loadAnimationAsAsset({
          container: selectWrapper,
          loop: false,
          autoplay: false,
          ...options
        }, 'StarReactionSelect');

        player.addEventListener('enterFrame', (frameNo) => {
          if(player.maxFrame === frameNo) {
            selectLoadPromise.then((selectPlayer) => {
              assumeType<LottiePlayer>(selectPlayer);
              appearWrapper.classList.add('hide');
              selectWrapper.classList.remove('hide');

              players.select = selectPlayer;
            }, noop);
          }
        });
      });

      loadPromises.push(promise);
    } else if(!selectWrapper || !availableReaction) {
      delete options.needFadeIn;
      delete options.withThumb;

      const wrap = () => {
        if(!doc) {
          return;
        }

        if(doc.stickerEmojiRaw) reactionDiv.setAttribute('aria-label', doc.stickerEmojiRaw);
        wrapSticker({
          doc,
          div: appearWrapper,
          liteModeKey: false,
          play: availableReaction === undefined ? true : undefined,
          ...options
        });
      };

      let doc = availableReaction?.static_icon, delay = false;
      if(!doc) {
        const result = await this.managers.acknowledged.appEmojiManager.getCustomEmojiDocument((reaction as Reaction.reactionCustomEmoji).document_id);
        if(!this.isEffects && reaction._ === 'reactionCustomEmoji') {
          Promise.resolve(result.result).then((doc) => {
            if(doc?.stickerEmojiRaw) {
              return Promise.resolve(apiManagerProxy.getReaction(doc.stickerEmojiRaw)).then((availableReaction) => {
                availableReaction && warmUpReactionEffect(availableReaction);
              });
            }
          }).catch(noop);
        }

        if(result.cached) {
          doc = await result.result;
        } else {
          delete options.loadPromises;
          delay = true;
          result.result.then((_doc) => (doc = _doc, wrap()));
        }
      }

      if(!delay) {
        wrap();
      }
    } else {
      let isFirst = true;
      wrapSticker({
        doc: availableReaction.appear_animation,
        div: appearWrapper,
        play: true,
        liteModeKey: false,
        ...options
      }).then(({render}) => render).then((player) => {
        assumeType<LottiePlayer>(player);

        players.appear = player;

        player.addEventListener('enterFrame', (frameNo) => {
          if(player.maxFrame === frameNo) {
            selectLoadPromise.then((selectPlayer) => {
              assumeType<LottiePlayer>(selectPlayer);
              appearWrapper.classList.add('hide');
              selectWrapper.classList.remove('hide');

              if(isFirst) {
                players.select = selectPlayer;
                isFirst = false;
              }
            }, noop);
          }
        });
      }, noop);

      const selectLoadPromise = wrapSticker({
        doc: availableReaction.select_animation,
        div: selectWrapper,
        liteModeKey: false,
        ...options
      }).then(({render}) => render).then((player) => {
        assumeType<LottiePlayer>(player);

        return lottieLoader.waitForFirstFrame(player);
      }).catch(noop);
    }

    scaleContainer.append(appearWrapper);
    selectWrapper && scaleContainer.append(selectWrapper);
    reactionDiv.append(scaleContainer);

    return Promise.all(loadPromises);
  }

  private onMouseMove = (e: MouseEvent) => {
    const reactionDiv = findUpClassName(e.target, REACTION_CLASS_NAME);
    if(!reactionDiv) {
      return;
    }

    const players = this.reactionsMap.get(reactionDiv);
    if(!players) {
      return;
    }

    if(!players.appear?.paused) {
      return;
    }

    const player = players.select;
    if(!player) {
      return;
    }

    if(player.paused) {
      player.autoplay = true;
      player.restart();
    }
  };
}
