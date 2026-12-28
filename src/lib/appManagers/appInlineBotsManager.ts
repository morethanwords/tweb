/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import type {MyTopPeer} from '@appManagers/appUsersManager';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import {BotInlineResult, Document, GeoPoint, InputCheckPasswordSRP, InputGeoPoint, MessageMedia, Photo} from '@layer';
import insertInDescendSortedArray from '@helpers/array/insertInDescendSortedArray';
import {AppManager} from '@appManagers/manager';
import getPhotoMediaInput from '@appManagers/utils/photos/getPhotoMediaInput';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import generateQId from '@appManagers/utils/inlineBots/generateQId';
import getDocumentMediaInput from '@appManagers/utils/docs/getDocumentMediaInput';

export class AppInlineBotsManager extends AppManager {
  private inlineResults: {[queryAndResultIds: string]: BotInlineResult} = {};
  private setHash: {
    [botId: UserId]: {
      peerId: PeerId,
      time: number
    }
  } = {};

  public getGeoInput(geo: GeoPoint): InputGeoPoint {
    return geo._ === 'geoPoint' ? {
      _: 'inputGeoPoint',
      lat: geo.lat,
      long: geo.long,
      accuracy_radius: geo.accuracy_radius
    } : {
      _: 'inputGeoPointEmpty'
    };
  }

  public getInlineResults(peerId: PeerId, botId: BotId, query = '', offset = '', geo?: GeoPoint) {
    return this.apiManager.invokeApi('messages.getInlineBotResults', {
      bot: this.appUsersManager.getUserInput(botId),
      peer: this.appPeersManager.getInputPeerById(peerId),
      query,
      geo_point: geo ? this.getGeoInput(geo) : undefined,
      offset
    }, {/* timeout: 1,  */stopTime: -1, noErrorBox: true}).then((botResults) => {
      const queryId = botResults.query_id;

      botResults.results.forEach((result) => {
        if(result._ === 'botInlineMediaResult') {
          if(result.document) {
            result.document = this.appDocsManager.saveDoc(result.document);
          }
          if(result.photo) {
            result.photo = this.appPhotosManager.savePhoto(result.photo);
          }
        } else {
          if(result.content) {
            result.content = this.appWebDocsManager.saveWebDocument(result.content);
          }
          if(result.thumb) {
            result.thumb = this.appWebDocsManager.saveWebDocument(result.thumb);
          }
        }

        this.inlineResults[generateQId(queryId, result.id)] = result;
      });

      return botResults;
    });
  }

  private pushPopularBot(botId: BotId) {
    this.appUsersManager.getTopPeers('bots_inline').then((topPeers) => {
      const botPeerId = botId.toPeerId();
      const index = topPeers.findIndex((topPeer) => topPeer.id === botPeerId);
      let topPeer: MyTopPeer;
      if(index !== -1) {
        topPeer = topPeers[index];
      } else {
        topPeer = {
          id: botPeerId,
          rating: 0
        };
      }

      ++topPeer.rating;
      insertInDescendSortedArray(topPeers, topPeer, 'rating');

      this.appStateManager.setKeyValueToStorage('topPeersCache');
    });
  }

  public switchToPM(fromPeerId: PeerId, botId: BotId, startParam: string) {
    this.setHash[botId] = {peerId: fromPeerId, time: Date.now()};
    return this.appMessagesManager.startBot(botId, undefined, startParam);
  }

  public async checkSwitchReturn(botId: BotId) {
    const bot = this.appUsersManager.getUser(botId);
    if(!bot || !bot.pFlags.bot || !bot.bot_inline_placeholder) {
      return;
    }

    const peerData = this.setHash[botId];
    if(peerData) {
      delete this.setHash[botId];
      if((Date.now() - peerData.time) < 3600e3) {
        return peerData.peerId;
      }
    }
  }

  public switchInlineQuery(peerId: PeerId, threadId: number | undefined, botId: BotId, query: string) {
    const message = '@' + this.appPeersManager.getPeerUsername(botId.toPeerId()) + ' ' + query;
    this.appDraftsManager.setDraft(peerId, threadId, message);
  }

  public callbackButtonClick(peerId: PeerId, mid: number, data?: Uint8Array, game?: boolean, password?: InputCheckPasswordSRP) {
    const message = this.appMessagesManager.getMessageByPeer(peerId, mid);
    // an anchored ephemeral message keeps the anchor mid, but its keyboard is the bot's: buttons answer by ephemeral id
    if(
      this.appMessagesManager.isEphemeralMessageId(mid) ||
      this.appMessagesManager.isEphemeralMessage(message) ||
      this.appMessagesManager.isAnchoredEphemeralMessage(message)
    ) {
      // * the first press of a button that takes the password has none in it yet (`pressWithPassword`)
      if(game || (password && password._ !== 'inputCheckPasswordEmpty')) {
        return Promise.resolve(undefined);
      }

      if(!message) {
        return Promise.resolve(undefined);
      }

      return this.appMessagesManager.getEphemeralCallbackAnswer(peerId, mid, data);
    }

    return this.apiManager.invokeApi('messages.getBotCallbackAnswer', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid)!,
      data,
      game,
      password
    }, {/* timeout: 1,  */stopTime: -1, noErrorBox: true});
  }

  public sendInlineResult(
    peerId: PeerId,
    botId: BotId,
    queryAndResultIds: string,
    options: Parameters<AppMessagesManager['sendOther']>[0] & {
      inlineResult?: BotInlineResult
    } = {}
  ) {
    const inlineResult = options.inlineResult ?? this.inlineResults[queryAndResultIds];
    if(!inlineResult) {
      return;
    }

    if(options.ephemeral) {
      return;
    }

    this.pushPopularBot(botId);
    const splitted = queryAndResultIds.split('_');
    const queryId = splitted.shift();
    const resultId = splitted.join('_');
    options.viaBotId = botId;
    options.queryId = queryId;
    options.resultId = resultId;
    options.peerId = peerId;
    options.forceOrdinary = true;
    this.appMessagesManager.stripEphemeralReply(options);
    if(inlineResult.send_message.reply_markup) {
      options.replyMarkup = inlineResult.send_message.reply_markup;
    }

    // a game is not counted as a used gif (tdesktop, iOS: its animation is not a gif the user picked)
    const inlineDocument = (inlineResult as BotInlineResult.botInlineMediaResult).document as MyDocument;
    if(inlineResult.type !== 'game' && inlineDocument?.type === 'gif') {
      this.appGifsManager.addRecentGif(inlineDocument.id);
    }

    if(inlineResult.send_message._ === 'botInlineMessageText') {
      this.appMessagesManager.sendText({
        ...options,
        peerId,
        text: inlineResult.send_message.message,
        entities: inlineResult.send_message.entities
      });
    } else {
      let caption: Parameters<AppMessagesManager['sendOther']>[0]['caption'];
      let inputMedia: Parameters<AppMessagesManager['sendOther']>[0]['inputMedia'], messageMedia: MessageMedia | undefined;
      const sendMessage = inlineResult.send_message;
      switch(sendMessage._) {
        case 'botInlineMessageMediaAuto': {
          if(inlineResult.type === 'game') {
            let gamePhoto: Photo = {_: 'photoEmpty', id: 0};
            let gameDocument: Document | undefined;

            if(inlineResult._ === 'botInlineMediaResult') {
              if(inlineResult.photo) gamePhoto = inlineResult.photo as Photo;
              if(inlineResult.document) gameDocument = inlineResult.document as Document;
            }

            messageMedia = {
              _: 'messageMediaGame',
              game: {
                _: 'game',
                id: 0,
                access_hash: 0,
                short_name: inlineResult.id || '',
                title: inlineResult.title || '',
                description: inlineResult.description || '',
                photo: gamePhoto,
                document: gameDocument
              }
            };
            break;
          }

          caption = {message: sendMessage.message, entities: sendMessage.entities};
          options.invertMedia = !!sendMessage.pFlags.invert_media;

          if(inlineResult._ === 'botInlineMediaResult') {
            const {document, photo} = inlineResult;
            if(document) {
              inputMedia = getDocumentMediaInput(document as MyDocument);
            } else {
              inputMedia = getPhotoMediaInput(photo as MyPhoto);
            }
          } else {
            const webDocument = inlineResult.content || inlineResult.thumb;

            if(webDocument) {
              if(inlineResult.type === 'photo') {
                inputMedia = {
                  _: 'inputMediaPhotoExternal',
                  pFlags: {},
                  url: webDocument.url
                };
              } else {
                inputMedia = {
                  _: 'inputMediaDocumentExternal',
                  pFlags: {},
                  url: webDocument.url
                };
              }

              options.webDocument = webDocument;
            }
          }

          break;
        }

        case 'botInlineMessageMediaGeo': {
          inputMedia = {
            _: 'inputMediaGeoPoint',
            geo_point: this.getGeoInput(sendMessage.geo)
          };

          options.geoPoint = sendMessage.geo;

          break;
        }

        case 'botInlineMessageMediaVenue': {
          inputMedia = {
            _: 'inputMediaVenue',
            geo_point: this.getGeoInput(sendMessage.geo),
            title: sendMessage.title,
            address: sendMessage.address,
            provider: sendMessage.provider,
            venue_id: sendMessage.venue_id,
            venue_type: sendMessage.venue_type
          };

          options.geoPoint = sendMessage.geo;

          break;
        }

        case 'botInlineMessageMediaContact': {
          inputMedia = {
            _: 'inputMediaContact',
            phone_number: sendMessage.phone_number,
            first_name: sendMessage.first_name,
            last_name: sendMessage.last_name,
            vcard: sendMessage.vcard
          };

          break;
        }

        // a widget sent from the results: the message shows it from the start, with its caption; its flags come with the
        // server's
        case 'botInlineMessageWidget': {
          caption = {message: sendMessage.message, entities: sendMessage.entities};
          options.invertMedia = !!sendMessage.pFlags.invert_media;
          messageMedia = {
            _: 'messageMediaWidget',
            pFlags: {},
            width: sendMessage.width,
            height: sendMessage.height,
            payload: sendMessage.payload,
            public_data: sendMessage.public_data,
            public_data_hash: sendMessage.public_data_hash,
            chat_data: sendMessage.chat_data,
            widget_id: sendMessage.widget_id
          };
          break;
        }

        case 'botInlineMessageMediaInvoice': {
          messageMedia = {
            _: 'messageMediaInvoice',
            title: sendMessage.title,
            description: sendMessage.description,
            photo: sendMessage.photo,
            currency: sendMessage.currency,
            total_amount: sendMessage.total_amount,
            pFlags: {
              shipping_address_requested: sendMessage.pFlags.shipping_address_requested,
              test: sendMessage.pFlags.test
            },
            start_param: ''
          };

          break;
        }
      }

      if(!inputMedia && messageMedia) {
        inputMedia = {
          _: 'messageMediaPending',
          messageMedia
        };
      }

      this.appMessagesManager.sendOther({...options, peerId, inputMedia, caption});
    }

    return true;
  }
}
