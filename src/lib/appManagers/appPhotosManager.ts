/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import isObject from '@helpers/object/isObject';
import safeReplaceArrayInObject from '@helpers/object/safeReplaceArrayInObject';
import {Photo, PhotoSize, PhotosPhotos} from '@layer';
import {ReferenceContext} from '@lib/storages/references';
import {AppManager} from '@appManagers/manager';

export type MyPhoto = Photo.photo;

export class AppPhotosManager extends AppManager {
  private photos: {
    [id: string]: MyPhoto
  } = {};

  public savePhoto(photo: Photo, context?: ReferenceContext) {
    if(!photo || photo._ === 'photoEmpty') return;

    const oldPhoto = this.photos[photo.id];
    if(photo.file_reference) {
      safeReplaceArrayInObject('file_reference', oldPhoto, photo);
      this.referencesStorage.saveContext(photo.file_reference, context);
    }

    if(photo.sizes?.length) {
      // * sometimes photoStrippedSize can be the last item
      photo.sizes.sort((a, b) => {
        return ((a as PhotoSize.photoSize).size || ((a as PhotoSize.photoSizeProgressive).sizes ? Infinity : 0)) - ((b as PhotoSize.photoSize).size || ((b as PhotoSize.photoSizeProgressive).sizes ? Infinity : 0));
      });

      const size = photo.sizes[photo.sizes.length - 1];
      if(size._ === 'photoSizeProgressive') {
        size.size = size.sizes[size.sizes.length - 1];
      }
    }

    if(oldPhoto) {
      return Object.assign(oldPhoto, photo);
    }

    return this.photos[photo.id] = photo;
  }

  public getUserPhotos(userId: UserId, maxId: Photo.photo['id'] = '0', limit: number = 20) {
    const inputUser = this.appUsersManager.getUserInput(userId);
    return this.apiManager.invokeApiCacheable('photos.getUserPhotos', {
      user_id: inputUser,
      offset: 0,
      limit,
      max_id: maxId
    }, {cacheSeconds: 60}).then((photosResult) => {
      this.appUsersManager.saveApiUsers(photosResult.users);
      const photoIds = photosResult.photos.map((photo, idx) => {
        photosResult.photos[idx] = this.savePhoto(photo, {type: 'profilePhoto', peerId: userId.toPeerId()});
        return photo.id;
      });

      if(maxId !== '0' && maxId) {
        const idx = photoIds.indexOf(maxId);
        if(idx !== -1) {
          photoIds.splice(idx, 1);
        }
      }

      return {
        count: (photosResult as PhotosPhotos.photosPhotosSlice).count || photoIds.length,
        photos: photoIds
      };
    });
  }

  public getPhoto(photoId: any/* MyPhoto | string */): MyPhoto {
    return isObject(photoId) ? photoId as MyPhoto : this.photos[photoId as any as string];
  }
}
