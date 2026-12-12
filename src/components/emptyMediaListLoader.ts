/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import ListLoader from '@helpers/listLoader';
import {Message} from '@layer';
import type {
  MediaItem,
  MediaListLoader,
  MediaListLoaderFactory,
  MediaListLoaderOptions
} from './appMediaPlaybackController';

export class EmptyMediaListLoader extends ListLoader<MediaItem, Message.message> implements MediaListLoader {
  public onEmptied?: () => void;

  constructor() {
    super({
      loadMore: async() => ({count: 0, items: []})
    });

    this.setLoaded(true, true);
    this.setLoaded(false, true);
  }

  public setOptions(options: MediaListLoaderOptions) {
    this.processItem = options.processItem;
    this.loadCount = options.loadCount ?? 50;
    this.loadWhenLeft = options.loadWhenLeft ?? 20;
    this.onJump = options.onJump;
    this.onEmptied = options.onEmptied;
    this.onLoadedMore = options.onLoadedMore;
  }

  public goRound(_length: number, _dispatchJump?: boolean): void {
  }

  public getPrevious(_withOtherSide?: boolean): MediaItem[] {
    return [];
  }

  public getNext(_withOtherSide?: boolean): MediaItem[] {
    return [];
  }

  public setCurrent(item: MediaItem) {
    this.current = item;
  }

  public cleanup() {
  }
}

export const emptyMediaListLoaderFactory: MediaListLoaderFactory = (options) => {
  const loader = new EmptyMediaListLoader();
  loader.setOptions(options);
  return loader;
};
