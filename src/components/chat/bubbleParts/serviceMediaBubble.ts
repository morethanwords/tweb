import {Photo, PhotoSize} from '@layer';
import {avatarNew, wrapPhotoToAvatar} from '@components/avatarNew';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import Button from '@components/button';
import {LangPackKey} from '@lib/langPack';
import {Middleware} from '@helpers/middleware';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import type ListenerSetter from '@helpers/listenerSetter';

const CLASS_NAME = 'bubble-service-media';

export type ServiceMediaBubbleButton = {
  text: LangPackKey,
  onClick: (e: MouseEvent) => void
};

export type WrapServiceMediaBubbleOptions = {
  container: HTMLElement,
  middleware: Middleware,
  lazyLoadQueue?: LazyLoadQueue,
  listenerSetter?: ListenerSetter,
  photo: Photo.photo,
  photoSize?: PhotoSize,
  size?: number,
  caption?: HTMLElement | DocumentFragment | string,
  onMediaClick?: (e: MouseEvent) => void,
  button?: ServiceMediaBubbleButton
};

export default function wrapServiceMediaBubble(options: WrapServiceMediaBubbleOptions) {
  const {
    container,
    middleware,
    lazyLoadQueue,
    listenerSetter,
    photo,
    photoSize,
    size = 100,
    caption,
    onMediaClick,
    button
  } = options;

  container.classList.add(CLASS_NAME + '-wrapper');

  const avatarContainer = document.createElement('div');
  avatarContainer.classList.add(CLASS_NAME + '-avatar-container');

  const avatar = avatarNew({
    middleware,
    size,
    isDialog: false,
    lazyLoadQueue
  });
  avatar.node.classList.add(CLASS_NAME + '-avatar');

  const loadPromise = wrapPhotoToAvatar(avatar, photo, size, photoSize);

  avatarContainer.append(avatar.node);

  if(onMediaClick) {
    avatarContainer.classList.add('is-clickable');
    attachClickEvent(avatarContainer, onMediaClick, {listenerSetter});
  }

  container.append(avatarContainer);

  if(caption) {
    const text = document.createElement('div');
    text.classList.add(CLASS_NAME + '-text');
    text.append(caption);
    container.append(text);
  }

  if(button) {
    const buttonElement = Button('bubble-service-button ' + CLASS_NAME + '-button', {
      noRipple: true,
      text: button.text
    });
    attachClickEvent(buttonElement, button.onClick, {listenerSetter});
    container.append(buttonElement);
  }

  return {avatar, avatarContainer, loadPromise};
}
