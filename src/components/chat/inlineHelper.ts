import type Chat from '@components/chat/chat';
import debounce from '@helpers/schedulers/debounce';
import {BotInlineMessage, WebDocument} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import LazyLoadQueue from '@components/lazyLoadQueue';
import Scrollable from '@components/scrollable';
import AutocompleteHelper from '@components/chat/autocompleteHelper';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import Button from '@components/button';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {MyPhoto} from '@appManagers/appPhotosManager';
import assumeType from '@helpers/assumeType';
import GifsMasonry from '@components/gifsMasonry';
import SuperStickerRenderer from '@components/emoticonsDropdown/tabs/SuperStickerRenderer';
import mediaSizes from '@helpers/mediaSizes';
import readBlobAsDataURL from '@helpers/blob/readBlobAsDataURL';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import renderMediaWithFadeIn from '@helpers/dom/renderMediaWithFadeIn';
import {AppManagers} from '@lib/managers';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import generateQId from '@appManagers/utils/inlineBots/generateQId';
import appDownloadManager from '@lib/appDownloadManager';
import {AnimationItemGroup} from '@components/animationIntersector';
import wrapPhoto from '@components/wrappers/photo';
import {i18n} from '@lib/langPack';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import type {Middleware} from '@helpers/middleware';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import {getWidgetSource, whenWidgetRenderingEnabled} from '@lib/widgetSandbox/payload';

const ANIMATION_GROUP: AnimationItemGroup = 'INLINE-HELPER';

export default class InlineHelper extends AutocompleteHelper {
  private scrollable: Scrollable;
  private lazyLoadQueue: LazyLoadQueue;
  private gifsMasonry: GifsMasonry;
  private superStickerRenderer: SuperStickerRenderer;
  private onChangeScreen: (() => void) | undefined;
  public checkQuery: ReturnType<typeof debounce<InlineHelper['_checkQuery']>>;

  constructor(
    appendTo: HTMLElement,
    controller: AutocompleteHelperController,
    private chat: Chat,
    private managers: AppManagers
  ) {
    super({
      appendTo,
      controller,
      listType: 'xy',
      waitForKey: ['ArrowUp', 'ArrowDown'],
      onSelect: (target) => {
        if(!target) return false; // can happen when there is only button
        if(this.chat.input.isEphemeralComposerMode()) return false;
        const {peerId, botId} = this.list.dataset;
        const {queryId, resultId} = (target as HTMLElement).dataset;
        if(resultId === undefined) return true;
        if(peerId === undefined || botId === undefined || queryId === undefined) return false;
        const {input} = this.chat;
        if(!input.handOffForQuickSend()) return false;
        // * read after the hand-off, which moves the turn on: a dictation started while the send waits (its
        // * confirmation, the schedule) owns the draft, and the send leaves it be
        const dictationTurn = input.getDictationTurn();
        return input.getReadyToSend(() => {
          const queryAndResultIds = generateQId(queryId, resultId);
          const sendingParams = this.chat.getMessageSendingParams();
          const chatTarget = getChatTarget(this.chat);
          input.whenSendingConfirmed(async() => {
            const typed = input.messageInputField.value;
            if(this.chat.starsAmount && this.chat.type !== ChatType.Scheduled && !sendingParams.ephemeral) {
              const confirmedPaymentResult = await input.showSlowModeTooltipIfNeeded() ?
                PAYMENT_REJECTED :
                await input.prepareStarsForMessage(chatTarget.peerId);
              if(confirmedPaymentResult === PAYMENT_REJECTED) {
                input.resetSendingFlags();
                // * the pick turned it off, and the results are still there to pick from
                this.toggleListNavigation(true);
                return;
              }

              sendingParams.confirmedPaymentResult = confirmedPaymentResult;
            }

            // * the chat may have gone to another while the price was asked about: that one's field is left alone
            const left = !isSameChatTarget(this.chat, chatTarget);
            const isRetyped = input.messageInputField.value !== typed;
            const clearDraft = !left && !isRetyped && !input.isDictationNewerThan(dictationTurn);
            const clearsDraft = clearDraft && !sendingParams.ephemeral;
            // * its clear comes back late, maybe after a dictation started in the field it emptied
            if(clearsDraft) input.expectOwnDraftClears(1);
            this.managers.appInlineBotsManager.sendInlineResult(peerId.toPeerId(), botId, queryAndResultIds, {
              ...sendingParams,
              clearDraft: clearDraft && !input.keepsChatDraft
            });

            if(!left) input.onMessageSent(!isRetyped, true, false, dictationTurn, !clearsDraft);
          });
        });
      }
    });

    this.container.classList.add('inline-helper');

    this.addEventListener('visible', () => {
      setTimeout(() => { // it is not rendered yet
        this.scrollable.scrollPosition = 0;
      }, 0);
    });

    this.checkQuery = debounce(this._checkQuery, 200, true, true);

    this.addEventListener('hidden', () => {
      if(this.onChangeScreen) {
        mediaSizes.removeEventListener('changeScreen', this.onChangeScreen);
        this.onChangeScreen = undefined;
      }
    });
  }

  public _checkQuery = async(peerId: PeerId, username: string, query: string, canSendInline: boolean, allowGuestChat?: boolean) => {
    const middleware = this.controller.getMiddleware();

    const peer = await this.managers.appUsersManager.resolveUsername(username);
    if(!middleware()) {
      throw 'PEER_CHANGED';
    }

    if(peer._ !== 'user' || !peer.pFlags.bot) {
      throw 'NOT_A_BOT';
    }

    // * a guest bot (bot_guestchat) is not an inline bot — a leading @guestbot is a plain, sendable
    // * guest-chat message, so hide the inline panel and let the composer send the text as-is
    if(allowGuestChat && peer.pFlags.bot_guestchat) {
      this.toggle(false);
      return {user: peer, renderPromise: Promise.resolve(), guestChat: true};
    }

    if(!canSendInline) {
      if(!middleware()) {
        throw 'PEER_CHANGED';
      }

      if(this.init) {
        this.init();
        this.init = undefined;
      }

      this.container.classList.add('cant-send');
      this.toggle(false);
      throw 'NO_INLINES';
    }

    const botId = peer.id;

    const renderPromise = this.managers.appInlineBotsManager.getInlineResults(peerId, botId, query).then((botResults) => {
      if(!middleware()) {
        throw 'PEER_CHANGED';
      }

      if(this.init) {
        this.init();
        this.init = undefined;
      }

      const list = this.list.cloneNode() as HTMLElement;
      list.dataset.peerId = '' + peerId;
      list.dataset.botId = '' + botId;

      const gifsMasonry = new GifsMasonry(list, ANIMATION_GROUP, this.scrollable, false);

      this.lazyLoadQueue.clear();
      this.superStickerRenderer.clear();

      const isGallery = !!botResults.pFlags.gallery;
      let hasWidgets = false;
      // * the widget previews of this set go with it: as the helper hides (another helper's suggestions in its place)
      // * or shows the next set — the helper's own middleware, which both clean
      const previews = this.getMiddleware();
      const renderResults = ({query_id, results}: typeof botResults) => {
        const loadPromises: Promise<any>[] = [];
        for(const item of results) {
          const container = document.createElement('div');
          container.classList.add('inline-helper-result');
          container.dataset.queryId = '' + query_id;
          container.dataset.resultId = item.id;

          const widget = item.send_message._ === 'botInlineMessageWidget' ? item.send_message : undefined;
          const preview = isGallery || widget ? undefined : document.createElement('div');
          if(preview) {
            preview.classList.add('inline-helper-result-preview');

            container.append(preview);
          }

          list.append(container);

          if(!isGallery || widget) {
            if(preview) {
              preview.classList.add('empty');
              setInnerHTML(preview, wrapEmojiText([...(item.title || '').trim()][0] || ''));
            }

            const title = document.createElement('div');
            title.classList.add('inline-helper-result-title');
            setInnerHTML(title, wrapEmojiText(item.title || ''));

            const description = document.createElement('div');
            description.classList.add('inline-helper-result-description');
            setInnerHTML(description, wrapRichText(item.description || '', {
              noCommands: true,
              noLinks: true
            }));

            container.append(title, description);

            if(widget) {
              hasWidgets = true;
              container.classList.add('is-widget');
              this.renderWidgetPreview(widget, container, generateQId(query_id, item.id), previews);
            }

            if(!isGallery) {
              const separator = document.createElement('div');
              separator.classList.add('inline-helper-separator');

              list.append(separator);
            }
          } else {
            container.classList.add('grid-item');
          }

          if(widget) continue;

          if(item._ === 'botInlineResult') {
            const {thumb} = item;
            if(thumb && thumb.mime_type?.indexOf('image/') === 0) {
              let mediaContainer: HTMLElement;
              if(preview) {
                mediaContainer = document.createElement('div');
                preview.append(mediaContainer);
              } else {
                mediaContainer = container;
              }

              mediaContainer.classList.add('media-container');
              isGallery && mediaContainer.classList.add('no-border-radius');

              this.lazyLoadQueue.push({
                div: container,
                load: () => {
                  return appDownloadManager.download({
                    dcId: 4,
                    location: {
                      _: 'inputWebFileLocation',
                      access_hash: (thumb as WebDocument.webDocument).access_hash,
                      url: thumb.url
                    },
                    size: thumb.size,
                    mimeType: thumb.mime_type
                  }).then((blob) => {
                    const image = new Image();
                    image.classList.add('media-photo');
                    readBlobAsDataURL(blob).then((dataURL) => {
                      renderMediaWithFadeIn({
                        container: mediaContainer,
                        media: image,
                        url: dataURL,
                        needFadeIn: liteMode.isAvailable('animations')
                      });
                    });
                  });
                }
              });
            }
          } else {
            const media = item.document as MyDocument || item.photo as MyPhoto;
            if((['sticker', 'gif'] as MyDocument['type'][]).includes((media as MyDocument)?.type) && isGallery) {
              assumeType<MyDocument>(media);

              if(media.type === 'gif') {
                gifsMasonry.add(media, container);
              } else if(media.type === 'sticker') {
                container.classList.add('super-sticker');
                this.superStickerRenderer.renderSticker(media, container, loadPromises);
                if(media.animated) {
                  this.superStickerRenderer.observeAnimated(container);
                }
              }
            } else if(media) {
              const size = isGallery ? 48 : undefined;
              isGallery && container.classList.add('no-border-radius');
              wrapPhoto({
                photo: media,
                container: isGallery ? container : preview,
                boxWidth: size,
                boxHeight: size,
                middleware,
                lazyLoadQueue: this.lazyLoadQueue,
                loadPromises
              });
            }
          }
        }

        return Promise.all(loadPromises);
      };

      let nextOffset = botResults.next_offset;
      const loadMore = () => {
        // * `middleware` is this query's, `previews` this list's on the screen: a page is only for both
        if(!nextOffset || !middleware() || !previews()) return;
        const offset = nextOffset;
        nextOffset = undefined; // one page at a time
        this.managers.appInlineBotsManager.getInlineResults(peerId, botId, query, offset).then((page) => {
          if(!middleware() || !previews()) return;
          if(page.results.length && page.next_offset !== offset) nextOffset = page.next_offset;
          renderResults(page).catch(noop);
          this.onChangeScreen?.();
          this.scrollable.onScroll();
        }, () => {
          nextOffset = offset; // the next scroll asks again, as in tdesktop
        });
      };

      return renderResults(botResults).then(() => {
        if(!middleware()) {
          gifsMasonry.clear();
          return;
        }

        list.classList.toggle('is-gallery', isGallery);
        list.classList.toggle('super-stickers', isGallery);
        this.container.classList.toggle('is-gallery', isGallery && !hasWidgets);

        const parent = this.list.parentElement;
        if(!parent) {
          gifsMasonry.clear();
          return;
        }
        parent.textContent = '';
        const switchTo = botResults.switch_pm || botResults.switch_webview;
        if(switchTo) {
          const btnSwitchTo = Button('btn-primary btn-secondary btn-primary-transparent primary');
          setInnerHTML(btnSwitchTo, wrapEmojiText(switchTo.text));
          attachClickEvent(btnSwitchTo, async(e) => {
            if(switchTo._ === 'inlineBotSwitchPM') {
              // * to the bot's chat, started with the result's parameter: its switch-inline button brings the user
              // * back to this chat (checkSwitchReturn), as tdesktop does (inline_results_inner.cpp, switchPm)
              await this.chat.appImManager.setInnerPeer({peerId: botId.toPeerId(false)});
              this.managers.appInlineBotsManager.switchToPM(peerId, botId, switchTo.start_param);
            } else {
              this.chat.openWebApp({
                botId,
                url: switchTo.url,
                isSimpleWebView: true,
                buttonText: switchTo.text,
                fromSwitchWebView: true
              });
            }
          });
          parent.append(btnSwitchTo);
        }
        parent.append(this.list = list);
        this.container.classList.remove('cant-send');

        this.gifsMasonry?.detach();
        this.gifsMasonry = gifsMasonry;
        gifsMasonry.attach();

        if(!this.onChangeScreen) {
          this.onChangeScreen = () => {
            if(this.container.classList.contains('is-gallery')) {
              const width = (this.list.childElementCount * mediaSizes.active.popupSticker.width) + (this.list.childElementCount - 1 * 1);
              this.list.style.width = width + 'px';
            } else {
              this.list.style.width = '';
            }
          };
          mediaSizes.addEventListener('changeScreen', this.onChangeScreen);
        }

        this.onChangeScreen();

        this.toggle(!botResults.results.length && !switchTo);
        this.scrollable.scrollPosition = 0;
        this.scrollable.lastScrollPosition = 0; // else the jump up from the previous list reads as scrolling away from the end
        this.scrollable.onScrolledBottom = loadMore;
        this.scrollable.onScroll(); // a page shorter than the panel has nothing to scroll
      });
    });

    return {user: peer, renderPromise, guestChat: false};
  };

  /**
   * A widget result (layer 233) runs as a preview (docs/sdk-v1.md §2.16): with its state, but no input — a tap on it
   * picks the result — no requests and nothing about the user. Once sent it is a message's widget.
   */
  private async renderWidgetPreview(widget: BotInlineMessage.botInlineMessageWidget, container: HTMLElement, key: string, middleware: Middleware) {
    if(!(await whenWidgetRenderingEnabled())) return;
    const loaded = await Promise.all([
      getWidgetSource(widget),
      import('@components/widgetSandbox/widgetBlock'),
      import('solid-js/web'),
      import('@lib/widgetSandbox/messageWidget')
    ]).catch(noop);
    if(!loaded || !middleware()) return;
    const [html, {default: WidgetBlock}, {render}, {getWidgetData}] = loaded;
    const div = document.createElement('div');
    div.classList.add('inline-helper-result-widget');
    container.append(div);
    middleware.onClean(render(() => WidgetBlock({
      html,
      width: widget.width,
      height: widget.height,
      widgetKey: 'inline_' + key,
      data: getWidgetData(widget),
      context: {preview: true},
      lazy: true,
      scrollable: this.scrollable
    }), div));
  }

  public init?() {
    this.list = document.createElement('div');
    this.list.classList.add('inline-helper-results');

    this.container.append(this.list);

    this.scrollable = new Scrollable(this.container);
    this.lazyLoadQueue = new LazyLoadQueue();
    this.superStickerRenderer = new SuperStickerRenderer({
      regularLazyLoadQueue: this.lazyLoadQueue,
      group: ANIMATION_GROUP,
      managers: this.managers
    });

    const span = i18n(POSTING_NOT_ALLOWED_MAP['send_inline']!);
    span.classList.add('inline-helper-cant-send');
    this.container.append(span);
  }
}
