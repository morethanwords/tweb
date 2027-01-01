import noop from '@helpers/noop';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';
import browserStyles from '@components/browser.module.scss';
import type {AiSendStyle} from '@components/chat/aiSendStyles';
import type {BotInlineResult} from '@layer';
import {defineStories, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';

import {
  EMBEDDED_PAGE_URL,
  channelChat,
  checkedGiftCode,
  makePreparedInlineMessage,
  myBoosts,
  passwordState,
  premiumGiftOptions,
  selfUser,
  starsGiveawayOptions,
  stickerDocument,
  storyItem,
  userFullWithRating
} from '../fixtures';

// * the editor keeps what it composed of a text for the page's life: a story that is to fail asks with a text of its own
export async function openAiEditorStory(ctx: PopupStoryContext, savedSendStyle?: AiSendStyle, text = 'a draft the editor will rewrite') {
  const [{openAiEditorPopup}, {default: HotReloadGuard}] = await Promise.all([
    import('@components/popups/aiEditorPopup'),
    import('@lib/solidjs/hotReloadGuardProvider')
  ]);

  openAiEditorPopup({
    peerId: ctx.peer('private'),
    text: {_: 'textWithEntities', text, entities: []},
    onApply: noop,
    onSend: () => true,
    savedSendStyle,
    onSaveSendStyle: () => true
  }, HotReloadGuard);
}

async function makeGradientPng(width: number, height: number, [x1, y1]: [number, number], [from, to]: [string, string]) {
  const [{default: canvasToBlob}, {paintBackdrop}] = await Promise.all([
    import('@helpers/canvas/canvasToBlob'),
    import('@components/popups/myQrCode/backdrop')
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if(ctx) {
    paintBackdrop(ctx, {
      kind: 'linear',
      x0: 0,
      y0: 0,
      x1,
      y1,
      stops: [{offset: 0, color: from}, {offset: 1, color: to}]
    }, width, height);
  }
  return canvasToBlob(canvas, 'image/png');
}

export async function makeSandboxPicture(width: number, height: number, name: string) {
  return new File([await makeGradientPng(width, height, [width, height], ['#2ea6ff', '#5b2ee5'])], name, {type: 'image/png'});
}

export async function makeSandboxPhotos(name: string, count: number) {
  const shapes: [number, number][] = [[600, 400], [300, 500], [400, 400], [800, 350]];
  const colors: [string, string][] = [['#ff5f6d', '#ffc371'], ['#11998e', '#38ef7d'], ['#2ea6ff', '#5b2ee5'], ['#f7971e', '#ffd200']];
  return Promise.all(Array.from({length: count}, async(_, idx) => {
    const [width, height] = shapes[idx % shapes.length];
    const extra = Math.floor(idx / shapes.length) * 10;
    const blob = await makeGradientPng(width + extra, height + extra, [width, height], colors[idx % colors.length]);
    return new File([blob], `${name}-${idx + 1}.png`, {type: 'image/png'});
  }));
}

export async function makePanorama() {
  return new File([await makeGradientPng(3000, 100, [3000, 0], ['#2ea6ff', '#5b2ee5'])], 'sandbox-panorama.png', {type: 'image/png'});
}

async function openPreparedMessage(
  ctx: PopupStoryContext,
  result: Partial<Pick<BotInlineResult.botInlineResult, 'title' | 'description'>> &
    Pick<BotInlineResult.botInlineResult, 'send_message'>
) {
  const {default: showWebAppPreparedMessagePopup} = await import('@components/popups/webAppPreparedMessage');
  showWebAppPreparedMessagePopup({
    botId: ctx.peer('bot').toUserId(),
    message: makePreparedInlineMessage(result)
  });
}

export function makeSendingChat(chat: any, peerId: PeerId = chat.peerId) {
  return {
    ...chat,
    peerId,
    getMessageSendingParams: () => ({...chat.getMessageSendingParams(), peerId}),
    input: {
      ...chat.input,
      verifyEphemeralCommand: () => true,
      isSendingConfirmed: () => Promise.resolve(true),
      showSlowModeTooltipIfNeeded: () => Promise.resolve(false),
      onHelperCancel: () => {}
    }
  };
}

export async function loadSandboxFile(url: string, name: string, type: string) {
  const response = await fetch(url);
  if(!response.ok) throw new Error('Sandbox media fixture could not be loaded');
  return new File([await response.blob()], name, {type});
}

export async function openSendingAttach(ctx: PopupStoryContext, files: File[], type: 'media' | 'document') {
  const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
  showNewMediaPopup(makeSendingChat(ctx.chat()), files, type);
}

export async function loadSandboxPhoto(name: string) {
  const {CHAT_INPUT_EDITOR_TEST_MEDIA_URL} = await import('@components/chat/inputEditor/testData');
  return loadSandboxFile(CHAT_INPUT_EDITOR_TEST_MEDIA_URL, name, 'image/jpeg');
}

export async function loadSandboxAnimation() {
  const {WEBP_PICTURE_URLS} = await import('@/tests/fixtures/webpPictures');
  return loadSandboxFile(WEBP_PICTURE_URLS.animation, 'sandbox-animation.webp', 'image/webp');
}

defineStories('Live streams', [false, true].map((active) => ({
  id: `rtmp/${active ? 'active' : 'start'}`,
  fixtureOnly: true,
  title: active ? 'Live stream settings' : 'Start a live stream',
  managers: {
    appGroupCallsManager: {
      fetchRtmpUrl: (_peerId: PeerId, revoke: boolean) => ({
        url: 'rtmp://localhost/sandbox',
        key: revoke ? 'sandbox-revoked-key' : 'sandbox-stream-key'
      })
    }
  },
  open: async(ctx) => {
    const {showRtmpStartStreamPopup} = await import('@components/rtmp/adminPopup');
    showRtmpStartStreamPopup({peerId: ctx.peer('channel'), active, onEndStream: noop});
  }
})));

defineStories('Composer & bots', [
  {
    id: 'checklist',
    title: 'New checklist',
    open: async(ctx) => {
      const {default: showChecklistPopup} = await import('@components/popups/checklist');
      showChecklistPopup({chat: ctx.chat()});
    }
  },
  {
    id: 'musicSearch',
    title: 'Music picker',
    managers: {
      appSavedMusicManager: {getSavedMusic: () => ({documents: [] as any[], count: 0, isEnd: true})}
    },
    open: async(ctx) => {
      const {default: showMusicSearchPopup} = await import('@components/popups/musicSearch');
      showMusicSearchPopup({chat: ctx.chat()});
    }
  },
  {
    id: 'newMedia',
    fixtureOnly: true,
    title: 'Attach media',
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      showNewMediaPopup(ctx.chat(), [await loadSandboxPhoto('sandbox-photo.jpg')], 'media');
    }
  },
  {
    id: 'newMedia/empty',
    fixtureOnly: true,
    title: 'Attach media with an empty file',
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      showNewMediaPopup(ctx.chat(), [await loadSandboxPhoto('sandbox-photo.jpg'), new File([], 'empty.txt', {type: 'text/plain'})], 'media');
    }
  },
  {
    id: 'newMedia/album',
    fixtureOnly: true,
    title: 'Attach several photos',
    open: async(ctx) => openSendingAttach(ctx, await makeSandboxPhotos('sandbox-photo', 4), 'media')
  },
  {
    id: 'newMedia/albums',
    fixtureOnly: true,
    title: 'Attach more photos than an album holds',
    open: async(ctx) => openSendingAttach(ctx, await makeSandboxPhotos('sandbox-photo', MESSAGES_ALBUM_MAX_SIZE + 1), 'media')
  },
  {
    id: 'newMedia/files',
    fixtureOnly: true,
    title: 'Attach several files',
    open: (ctx) => openSendingAttach(ctx, [
      'sandbox-first.txt',
      'sandbox-second.txt',
      'sandbox-third-with-a-name-far-too-long-to-be-shown-whole-in-its-row.txt'
    ].map((name) => new File([name], name, {type: 'text/plain'})), 'document')
  },
  {
    id: 'newMedia/panorama',
    fixtureOnly: true,
    title: 'Attach a photo and a panorama too wide for a photo',
    open: async(ctx) => openSendingAttach(ctx, [await loadSandboxPhoto('sandbox-photo.jpg'), await makePanorama()], 'media')
  },
  {
    id: 'newMedia/animatedWebp',
    fixtureOnly: true,
    title: 'Attach a still WebP and an animated one',
    open: async(ctx) => {
      const [{default: showNewMediaPopup}, {WEBP_PICTURE_URLS}] = await Promise.all([
        import('@components/popups/newMedia'),
        import('@/tests/fixtures/webpPictures')
      ]);
      showNewMediaPopup(makeSendingChat(ctx.chat()), [
        await loadSandboxFile(WEBP_PICTURE_URLS.still, 'sandbox-still.webp', 'image/webp'),
        await loadSandboxAnimation()
      ], 'media');
    }
  },
  {
    id: 'newMedia/animatedWebpInAlbum',
    fixtureOnly: true,
    title: 'Replace a picture of an album with an animated WebP',
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      const chat = makeSendingChat(ctx.chat());
      chat.input = {...chat.input, editMessage: {...ctx.message(), grouped_id: 'sandbox-album'}};
      showNewMediaPopup(chat, [await loadSandboxAnimation()], 'media');
    }
  },
  {
    id: 'newMedia/paidPhoto',
    fixtureOnly: true,
    title: 'Attach a photo to a channel post that can be paid for',
    managers: {appProfileManager: {getChannelFull: () => ({_: 'channelFull', pFlags: {paid_media_allowed: true}})}},
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      showNewMediaPopup(makeSendingChat(ctx.chat(), ctx.peer('channel')), [await loadSandboxPhoto('sandbox-photo.jpg')], 'media');
    }
  },
  {
    id: 'newMedia/music',
    fixtureOnly: true,
    title: 'Attach a tagged track',
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      const {makeMp3, id3TextFrame, id3PictureFrame} = await import('@/tests/fixtures/taggedMp3');
      const cover = await makeGradientPng(64, 64, [64, 64], ['#ff8a00', '#5b2ee5']);
      const mp3 = makeMp3([
        id3TextFrame('TIT2', 'Sandbox Song With a Name Too Long for One Row', 1),
        id3TextFrame('TPE1', 'Sandbox Artist', 0),
        id3PictureFrame('image/png', new Uint8Array(await cover.arrayBuffer()))
      ]);
      showNewMediaPopup(ctx.chat(), [new File([mp3], 'sandbox-track.mp3', {type: 'audio/mpeg'})], 'document');
    }
  },
  {
    id: 'newMedia/video',
    fixtureOnly: true,
    title: 'Attach video',
    open: async(ctx) => {
      const {default: showNewMediaPopup} = await import('@components/popups/newMedia');
      const {default: url} = await import('@/tests/fixtures/ephemeralBot/media/video.mp4?url');
      showNewMediaPopup(ctx.chat(), [await loadSandboxFile(url, 'sandbox-video.mp4', 'video/mp4')], 'media');
    }
  },
  ...(['new', 'added', 'archived', 'addressInTitle'] as const).map((state): Omit<PopupStory, 'group'> => ({
    id: state === 'new' ? 'stickers' : `stickers/${state}`,
    fixtureOnly: true,
    title: {
      new: 'Sticker set preview',
      added: 'Added sticker set',
      archived: 'Archived sticker set',
      addressInTitle: 'Sticker set with an address in its title'
    }[state],
    managers: {
      appStickersManager: {
        getStickerSet: () => ({
          set: {
            _: 'stickerSet',
            pFlags: state === 'archived' ? {archived: true} : {},
            id: '8001',
            access_hash: '8001',
            title: state === 'addressInTitle' ? 'https://accounts.example.com.session.example.org/ @durov \u{1F389}' : 'Sandbox Stickers',
            short_name: 'sandbox_stickers',
            count: 1,
            hash: 0,
            installed_date: state === 'added' || state === 'archived' ? 1700000000 : undefined
          },
          documents: [stickerDocument],
          packs: []
        })
      }
    },
    open: async() => {
      const {default: showStickersPopup} = await import('@components/popups/stickers');
      showStickersPopup({_: 'inputStickerSetShortName', short_name: 'sandbox_stickers'});
    }
  })),
  ...[false, true].map((noForwards): Omit<PopupStory, 'group'> => ({
    id: noForwards ? 'translate/noForwards' : 'translate',
    title: noForwards ? 'Translate a message that cannot be copied' : 'Translate a message',
    managers: {
      appTranslationsManager: {
        translateText: () => ({_: 'textWithEntities', text: 'Переведённый текст', entities: []})
      }
    },
    open: async(ctx) => {
      const [{openTranslatePopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/translate'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      openTranslatePopup({
        peerId: ctx.peer('private'),
        message: ctx.message('private'),
        detectedLanguage: 'en',
        noForwards
      }, HotReloadGuard);
    }
  })),
  {
    id: 'instantView/layer229',
    title: 'Instant View — buttons and folded quotes',
    surface: `.${browserStyles.Browser}`,
    fixtureOnly: true,
    open: async() => {
      const [{openInstantViewInAppBrowser, closeInAppBrowser}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/browser'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);
      const text = (value: string) => ({_: 'textPlain' as const, text: value});
      const cell = (value: string) => ({_: 'pageTableCell' as const, pFlags: {}, text: text(value)});
      openInstantViewInAppBrowser({
        cachedPage: {
          _: 'page',
          pFlags: {},
          url: 'https://telegram.org/sandbox',
          photos: [],
          documents: [],
          views: 0,
          blocks: [
            {_: 'pageBlockTitle', text: text('Buttons in a page')},
            {_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [
              text('Read '),
              {_: 'textButton', text: text('the docs'), type: {_: 'inlineButtonTypeUrl', url: 'https://core.telegram.org'}},
              text(' or '),
              {
                _: 'textButton',
                text: text('copy the code'),
                type: {_: 'inlineButtonTypeCopy', copy_text: 'TELEGRAM'},
                style: {_: 'richButtonStyle', pFlags: {link: true}}
              },
              text(' — both work anywhere.')
            ]}},
            {_: 'pageBlockButtonRow', pFlags: {}, buttons: [
              {
                _: 'pageButton',
                text: text('Open site'),
                type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'},
                style: {_: 'richButtonStyle', pFlags: {bg_primary: true}}
              },
              {_: 'pageButton', text: text('Copy'), type: {_: 'inlineButtonTypeCopy', copy_text: 'TELEGRAM'}},
              {_: 'pageButton', text: text('Vote'), type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([1])}}
            ]},
            {_: 'pageBlockButtonRow', pFlags: {align_right: true}, buttons: [
              {
                _: 'pageButton',
                text: text('Accept'),
                type: {_: 'inlineButtonTypeDisabled'},
                style: {_: 'richButtonStyle', pFlags: {bg_success: true}}
              },
              {
                _: 'pageButton',
                text: text('Decline'),
                type: {_: 'inlineButtonTypeCopy', copy_text: 'no'},
                style: {_: 'richButtonStyle', pFlags: {bg_danger: true}}
              }
            ]},
            {
              _: 'pageBlockBlockquote',
              pFlags: {collapsed: true},
              text: text('A folded quote keeps a few lines in sight.\nThe rest waits for a click.\nLine three.\nLine four.\nLine five.'),
              caption: text('Author')
            },
            {_: 'pageBlockTable', pFlags: {bordered: true, compact: true}, title: text('Compact table'), rows: [
              {_: 'pageTableRow', cells: [cell('One'), cell('Two')]},
              {_: 'pageTableRow', cells: [cell('Three'), cell('Four')]}
            ]}
          ]
        },
        HotReloadGuardProvider: HotReloadGuard
      });
      return closeInAppBrowser;
    }
  },
  {
    id: 'aiEditor',
    title: 'AI editor',
    open: (ctx) => openAiEditorStory(ctx)
  },
  {
    id: 'aiEditor/applyOnSend',
    title: 'AI editor — applied on send',
    managers: {
      aiTonesManager: {
        composeMessageWithAi: () => ({ok: true, data: {
          resultText: {_: 'textWithEntities', text: 'A draft the editor will rewrite.', entities: []}
        }})
      }
    },
    open: (ctx) => openAiEditorStory(ctx, {proofRead: true})
  },
  {
    id: 'webApp/miniApp',
    fixtureOnly: true,
    title: 'Mini app',
    managers: (ctx) => ({
      appProfileManager: {
        getProfile: () => ({
          _: 'userFull',
          pFlags: {},
          id: ctx.peer('bot'),
          settings: {_: 'peerSettings', pFlags: {}},
          bot_info: {_: 'botInfo', pFlags: {}, user_id: ctx.peer('bot'), description: 'A sandbox mini app'}
        })
      }
    }),
    open: async(ctx) => {
      const {default: showWebAppPopup} = await import('@components/popups/webApp');
      showWebAppPopup({
        webViewResultUrl: {_: 'webViewResultUrl', pFlags: {}, query_id: '1', url: EMBEDDED_PAGE_URL},
        webViewOptions: {botId: ctx.peer('bot').toUserId(), peerId: ctx.peer('private')}
      });
    }
  },
  {
    id: 'payment/verification',
    fixtureOnly: true,
    title: 'Payment verification (3-D Secure)',
    open: async(ctx) => {
      const {default: showPaymentVerificationPopup} = await import('@components/popups/paymentVerification');
      showPaymentVerificationPopup({url: EMBEDDED_PAGE_URL});
    }
  },
  {
    id: 'webApp/preparedMessage',
    fixtureOnly: true,
    title: 'Mini app wants to share a message',
    open: (ctx) => openPreparedMessage(ctx, {
      title: 'A prepared message',
      description: 'sent on the bot’s behalf',
      send_message: {
        _: 'botInlineMessageText',
        pFlags: {},
        message: 'Sent from a mini app'
      }
    })
  },
  {
    id: 'webApp/alert',
    title: 'Mini app shows a message of its own',
    open: async(ctx) => {
      const {default: showWebAppAlert} = await import('@components/popups/webAppAlert');
      showWebAppAlert({
        botPeerId: ctx.peer('bot'),
        title: 'Telegram',
        message: 'Words of the mini app, in a popup of the client.',
        buttons: [{type: 'ok', id: 'ok', text: ''}, {type: 'cancel', id: 'cancel', text: ''}]
      });
    }
  },
  {
    id: 'webApp/preparedMessageLinkPreview',
    fixtureOnly: true,
    title: 'Mini app wants to share a message with a link preview',
    open: (ctx) => openPreparedMessage(ctx, {
      title: 'A card',
      send_message: {
        _: 'botInlineMessageMediaWebPage',
        pFlags: {invert_media: true},
        message: 'Happy birthday!',
        url: 'https://cards.example/your-card'
      }
    })
  },
  {
    id: 'webApp/emojiStatusAccess',
    fixtureOnly: true,
    title: 'Mini app wants to set your emoji status',
    open: async(ctx) => {
      const {default: showWebAppEmojiStatusAccessPopup} = await import('@components/popups/webAppEmojiStatusAccess');
      showWebAppEmojiStatusAccessPopup({
        botId: ctx.peer('bot'),
        sticker: stickerDocument,
        period: 3600,
        onFinish: noop
      });
    }
  }
]);

defineStories('Boosts & invites', [
  {
    id: 'giftLink',
    fixtureOnly: true,
    title: 'Gift code link',
    managers: {
      appPaymentsManager: {checkGiftCode: () => checkedGiftCode}
    },
    open: async(ctx) => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      showGiftLinkPopup('sandbox-gift-code');
    }
  },
  {
    id: 'reassignBoost',
    fixtureOnly: true,
    title: 'Reassign a boost',
    open: async(ctx) => {
      const [{default: showReassignBoostPopup}, {mockAppConfig}] = await Promise.all([
        import('@components/popups/reassignBoost'),
        import('../mockManagers')
      ]);

      showReassignBoostPopup(ctx.peer('channel'), myBoosts, mockAppConfig);
    }
  },
  {
    id: 'boostsViaGifts',
    title: 'Boost via a giveaway',
    managers: {
      appPaymentsManager: {
        getPremiumGiftCodeOptions: () => premiumGiftOptions,
        getStarsGiveawayOptions: () => starsGiveawayOptions
      },
      appProfileManager: {getChannelFull: () => ({_: 'channelFull', pFlags: {}, id: channelChat.id})}
    },
    open: async(ctx) => {
      const {default: showBoostsViaGiftsPopup} = await import('@components/popups/boostsViaGifts');
      showBoostsViaGiftsPopup(ctx.peer('channel'));
    }
  },
  {
    id: 'chooseStory',
    title: 'Choose a story for an album',
    managers: {
      appStoriesManager: {
        getStoriesArchive: () => ({count: 1, stories: [storyItem], pinnedToTop: undefined as any[] | undefined}),
        getPinnedStories: () => ({count: 1, stories: [storyItem], pinnedToTop: undefined as any[] | undefined}),
        cantPinDeleteStories: () => ({cantPin: false, cantDelete: false}),
        getAlbums: () => [] as any[],
        hasRights: () => true,
        hasRightsMany: () => true
      }
    },
    open: async(ctx) => {
      const {default: showChooseStoryPopup} = await import('@components/popups/chooseStoryPopup');
      showChooseStoryPopup({peerId: ctx.peer('self'), albumId: 1, onFinish: noop});
    }
  }
]);

defineStories('Stars & payments (more)', [
  {
    id: 'starsRating',
    fixtureOnly: true,
    title: 'Stars rating',
    open: async(ctx) => {
      const {default: showStarsRatingPopup} = await import('@components/popups/starsRating');
      showStarsRatingPopup({user: selfUser, userFull: userFullWithRating});
    }
  },
  {
    id: 'starReaction',
    title: 'Send a paid (star) reaction',
    open: async(ctx) => {
      const {default: showStarReactionPopup} = await import('@components/popups/starReaction');
      showStarReactionPopup(ctx.peer('channel'), ctx.mid('channel'), ctx.chat());
    }
  },
  {
    id: 'payment/invoice',
    fixtureOnly: true,
    title: 'Invoice checkout',
    open: async(ctx) => {
      const [{createPaymentPopup}, {paymentForm}] = await Promise.all([
        import('@components/popups/payment'),
        import('../fixtures')
      ]);

      await createPaymentPopup({
        paymentForm,
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: ctx.mid('private')}
      });
    }
  },
  {
    id: 'payment/invoiceSavedInfo',
    fixtureOnly: true,
    title: 'Invoice checkout with saved information',
    open: async(ctx) => {
      const [{createPaymentPopup}, {paymentForm, savedPaymentInfo}] = await Promise.all([
        import('@components/popups/payment'),
        import('../fixtures')
      ]);

      await createPaymentPopup({
        paymentForm: {...paymentForm, saved_info: savedPaymentInfo},
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: ctx.mid('private')}
      });
    }
  },
  {
    id: 'payment/starsPay',
    fixtureOnly: true,
    title: 'Pay with Stars',
    open: async(ctx) => {
      const [{createPaymentPopup}, {starsPaymentForm}] = await Promise.all([
        import('@components/popups/payment'),
        import('../fixtures')
      ]);

      await createPaymentPopup({
        paymentForm: starsPaymentForm,
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: ctx.mid('private')}
      });
    }
  },
  {
    id: 'payment/cardConfirmation',
    fixtureOnly: true,
    title: 'Confirm a saved card',
    open: async(ctx) => {
      const {default: showPaymentCardConfirmationPopup} = await import('@components/popups/paymentCardConfirmation');
      showPaymentCardConfirmationPopup({card: 'Visa •••• 4242', passwordState});
    }
  },
  {
    id: 'emailSetup',
    fixtureOnly: true,
    title: 'Add a login email',
    open: async(ctx) => {
      const {showEmailSetupPopup} = await import('@components/popups/emailSetup');
      showEmailSetupPopup({purpose: {_: 'emailVerifyPurposeLoginChange'}, noskip: false});
    }
  }
]);

defineStories('Profile', (['username', 'phone'] as const).map((type) => ({
  id: `collectibleInfo/${type}`,
  fixtureOnly: true,
  title: type === 'username' ? 'Collectible username' : 'Collectible phone number',
  managers: {
    appProfileManager: {
      getCollectibleInfo: () => ({
        _: 'fragment.collectibleInfo',
        purchase_date: 1667260800,
        currency: 'USD',
        amount: 1290000,
        crypto_currency: 'TON',
        crypto_amount: '5000000000000',
        url: 'https://fragment.com'
      })
    }
  },
  open: async(ctx) => {
    const {default: showCollectibleInfoPopup} = await import('@components/popups/collectibleInfo');
    const peerId = ctx.peer('private');
    showCollectibleInfoPopup(type === 'username' ? {peerId, username: 'sandbox'} : {peerId, phone: '88800809944'});
  }
})));

const peerProfileManagers = (getProfileByPeerId: (peerId: PeerId) => object) => ({
  appProfileManager: {
    getProfileByPeerId,
    getProfile: (userId: UserId) => getProfileByPeerId(userId.toPeerId(false))
  },
  appMessagesManager: {
    getSearchCounters: (peerId: PeerId, filters: {_: string}[]) => filters.map((filter) => ({
      _: 'messages.searchCounter',
      pFlags: {},
      filter,
      count: 0
    }))
  },
  appChatsManager: {
    getChannelRecommendations: () => ({_: 'messages.chats', chats: [] as any[]})
  },
  appStoriesManager: {
    getPeerStories: (peerId: PeerId) => ({
      _: 'peerStories',
      pFlags: {},
      peer: peerId.isUser() ?
        {_: 'peerUser', user_id: peerId.toUserId()} :
        {_: 'peerChannel', channel_id: peerId.toChatId()},
      stories: [] as any[]
    }),
    getPinnedStories: () => ({count: 0, stories: [] as any[]}),
    getStoriesArchive: () => ({count: 0, stories: [] as any[]})
  }
});

defineStories('Profile', [
  {
    id: 'peerProfile/user',
    title: 'Profile — a user',
    managers: peerProfileManagers((peerId) => ({
      _: 'userFull',
      pFlags: {},
      id: peerId.toUserId(),
      about: 'Writes the sandbox stories',
      settings: {_: 'peerSettings', pFlags: {}}
    })),
    open: async(ctx) => {
      const {default: showPeerProfilePopup} = await import('@components/popups/peerProfile');
      await showPeerProfilePopup({peerId: ctx.peer('private')});
    }
  },
  {
    id: 'peerProfile/channel',
    title: 'Profile — a channel',
    managers: peerProfileManagers((peerId) => ({
      _: 'channelFull',
      pFlags: {},
      id: peerId.toChatId(),
      about: 'News of the sandbox'
    })),
    open: async(ctx) => {
      const {default: showPeerProfilePopup} = await import('@components/popups/peerProfile');
      await showPeerProfilePopup({peerId: ctx.peer('channel')});
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
