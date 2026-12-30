import type Chat from '@components/chat/chat';
import ListenerSetter from '@helpers/listenerSetter';
import mediaSizes from '@helpers/mediaSizes';
import preloadAnimatedEmojiSticker from '@helpers/preloadAnimatedEmojiSticker';
import {MyDocument} from '@appManagers/appDocsManager';
import {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import SuperStickerRenderer from '@components/emoticonsDropdown/tabs/SuperStickerRenderer';
import LazyLoadQueue from '@components/lazyLoadQueue';
import Scrollable from '@components/scrollable';
import attachMediaPeekListeners from '@components/mediaPeek';
import AutocompleteHelper from '@components/chat/autocompleteHelper';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default class StickersHelper extends AutocompleteHelper {
  private scrollable: Scrollable;
  private onChangeScreen: (() => void) | undefined;
  private listenerSetter: ListenerSetter | undefined;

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
      onSelect: async(target) => {
        // Like Recents, suggestions don't count as choosing from a pack.
        (target as HTMLElement).dataset.localStickerCategory = 'suggestions';
        return !(await this.chat.input.emoticonsDropdown.onMediaClick({target}, true));
      },
      waitForKey: ['ArrowUp', 'ArrowDown']
    });

    this.container.classList.add('stickers-helper');

    this.addEventListener('visible', () => {
      setTimeout(() => { // it is not rendered yet
        this.scrollable.scrollPosition = 0;
      }, 0);

      if(!this.chat.isStandalone) rootScope.dispatchEventSingle('choosing_sticker', true);
    });

    this.addEventListener('hidden', () => {
      if(this.onChangeScreen) {
        mediaSizes.removeEventListener('changeScreen', this.onChangeScreen);
        this.onChangeScreen = undefined;

        this.listenerSetter?.removeAll();
        this.listenerSetter = undefined;
      }

      if(!this.chat.isStandalone) rootScope.dispatchEventSingle('choosing_sticker', false);
    });
  }

  public checkEmoticon(emoticon: string) {
    const managers = bindManagersToSession(this.managers);
    const middleware = this.getMiddleware();

    preloadAnimatedEmojiSticker(emoticon);
    managers.appStickersManager.getStickersByEmoticon({
      emoticon,
      includeOurStickers: true,
      includeServerStickers: this.chat.appSettings.stickers.suggest === 'all'
    }).then((stickers) => {
      if(!middleware()) {
        return;
      }

      if(this.init) {
        this.init();
        this.init = undefined;
      }

      const container = this.list.cloneNode() as HTMLElement;

      let ready: Promise<void>;

      if(stickers.length) {
        const lazyLoadQueue = new LazyLoadQueue();
        const superStickerRenderer = new SuperStickerRenderer({
          regularLazyLoadQueue: lazyLoadQueue,
          group: this.chat.animationGroup,
          managers
        });

        ready = new Promise<void>((resolve) => {
          const promises: Promise<any>[] = [];
          stickers.forEach((sticker) => {
            container.append(superStickerRenderer.renderSticker(sticker as MyDocument, undefined, promises));
          });

          (Promise.all(promises) as Promise<any>).finally(resolve);
        });

        middleware.onClean(() => {
          lazyLoadQueue.clear();
          setTimeout(() => superStickerRenderer.destroy(), 500); // * fix video flick
        });
      } else {
        ready = Promise.resolve();
      }

      ready.then(() => {
        this.list.replaceWith(container);
        this.list = container;

        if(!this.onChangeScreen) {
          this.onChangeScreen = () => {
            const width = (this.list.childElementCount * mediaSizes.active.esgSticker.width) + (this.list.childElementCount - 1 * 1);
            this.list.style.width = width + 'px';
          };
          mediaSizes.addEventListener('changeScreen', this.onChangeScreen);

          this.listenerSetter = new ListenerSetter();
          attachMediaPeekListeners({listenTo: this.container, listenerSetter: this.listenerSetter});
        }

        this.onChangeScreen();

        this.toggle(!stickers.length);
        this.scrollable.scrollPosition = 0;
      });
    });
  }

  public init?() {
    this.list = document.createElement('div');
    this.list.classList.add('stickers-helper-stickers', 'super-stickers');

    this.container.append(this.list);

    this.scrollable = new Scrollable(this.container);
  }
}
