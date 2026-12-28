import {AiComposeTone, AicomposeTones, DraftMessage, InputAiComposeStyle, InputAiComposeTone, InputRichMessage, RichMessage, TextWithEntities} from '@layer';
import type {State} from '@config/state';
import {AppManager} from '@lib/appManagers/manager';
import {flattenRichMessageSummary} from '@lib/richMessage';
import getAiComposeToneKey, {getInputAiComposeToneKey} from '@appManagers/utils/aiTones/getAiComposeToneKey';
import {AiChatStyle, isEmptyAiComposeStyle, isSameAiComposeStyle} from '@appManagers/utils/aiTones/aiChatStyle';
import KeyedQueue from '@appManagers/utils/keyedQueue';
import {parseStoredJSON} from '@helpers/storedChoice';
import throttleWith from '@helpers/schedulers/throttleWith';
import isObject from '@helpers/object/isObject';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';

type Tone = AiComposeTone;

export type ComposeMessageWithAiArgs = {
  text: TextWithEntities;
  richMessage?: InputRichMessage.inputRichMessage;
  createRichMessage?: boolean;
  customPrompt?: string;
  toneNameOrId?: string;
  /** a tone as a chat's style names it: asked for as it is, in this account's list or not */
  tone?: InputAiComposeTone;
  defaultTone?: string;
  proofRead?: boolean;
  translateTo?: string;
  emojify?: boolean;
};

/** What a chat can keep to rewrite its messages with: the server keeps no prompt */
export type AiChatStyleRequest = Pick<ComposeMessageWithAiArgs, 'tone' | 'toneNameOrId' | 'proofRead' | 'translateTo' | 'emojify'>;

export type SetAiChatStyleResult = {ok: boolean, isToneMissing?: boolean};

const TONE_INVALID: ErrorType = 'AICOMPOSE_TONE_INVALID';
// The errors tdesktop takes for a tone that is gone (api_compose_with_ai.cpp)
const TONE_MISSING_ERRORS = new Set<ErrorType>(['AICOMPOSE_TONE_SLUG_INVALID', TONE_INVALID, 'TONE_NOT_FOUND']);
// The server leaves a deleted tone out of the request: with nothing else asked for, it finds no task
const TASK_MISSING: ErrorType = 'AI_COMPOSE_TASK_MISSING';
const isToneInvalid = (error: ApiError) => TONE_MISSING_ERRORS.has(error?.type);

export type ComposeMessageWithAiOkResultData = {
  resultText: TextWithEntities;
  diffText?: TextWithEntities;
  resultRichMessage?: RichMessage;
};

export type ComposeMessageWithAiResult = {
  ok: false;
  isPremiumFlood: boolean;
  isToneMissing?: boolean;
} | {
  ok: true;
  data: ComposeMessageWithAiOkResultData;
};

const getDefaultToneInput = (tone: string): InputAiComposeTone => ({_: 'inputAiComposeToneDefault', tone});

export type CreateToneArgs = {
  displayAuthor?: boolean;
  emojiId: string | number;
  title: string;
  prompt: string;
};

export type EditToneArgs = Partial<CreateToneArgs> & {
  toneId: number | string;
};

export class AiTonesManager extends AppManager {
  private tones: Tone[] = [];
  private tonesMap = new Map<string, Tone>();
  private tonesHash: number | string = 0;
  private isStale = true;
  /** changes of the list told of: a read asked for before the last of them leaves it stale */
  private tonesChanges = 0;

  private fetchingTonesPromise?: Promise<Tone[]>;

  /** what the server keeps: a save is in once it went through, as in tdesktop */
  private chatStyles: State['aiChatStyles'] = {};
  /** saves of a chat go to the server one after another, in the order they were made (tdesktop's afterRequest) */
  private chatStyleQueue = new KeyedQueue<PeerId>();
  /** the drafts clock's tick of a chat's last change known here (a save or a push): a read asked for before it is older */
  private chatStyleChanges = new Map<PeerId, number>();
  // * once for every chat a list of dialogs changes
  private saveChatStyles = throttleWith(queueMicrotask, () => {
    this.appStateManager.pushToState('aiChatStyles', {...this.chatStyles});
  });

  constructor() {
    super();
    this.name = 'AiTonesManager';
  }

  public clear: (init?: boolean) => void = () => {
    this.tones = [];
    this.tonesMap.clear();
    this.tonesHash = 0;
    this.markTonesStale();
    this.fetchingTonesPromise = undefined;
    // * the state is cleared after a gap too long to fill: a style turned off meanwhile would stay. They come again with
    // * the dialogs and the drafts read anew
    this.chatStyles = {};
    this.chatStyleChanges.clear();
    this.saveChatStyles();
  };

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updateAiComposeTones: () => {
        this.markTonesStale();
        // * read anew at once, as tdesktop does, after a read already on its way: the chats' labels follow the list
        Promise.resolve(this.fetchingTonesPromise).catch(noop).then(() => this.getTones()).catch(noop);
      }
    });

    const loaded = this.appStateManager.getState().then((state) => {
      this.chatStyles = {...state.aiChatStyles};
      return state.aiSendStyles;
    });

    // * the chats are asked for by their peers, loaded from the account's storage by then
    this.rootScope.addEventListener('managers_ready', () => {
      const {myId} = this.rootScope;
      if(myId) loaded.then((kept) => this.carryOverKeptStyles(myId, kept));
    }, {once: true});
  }

  public getChatStyle(peerId: PeerId) {
    return this.chatStyles[peerId];
  }

  /** A chat's style as a draft from the server carries it: a draft of the chat itself without one says it has none */
  public applyDraftChatStyle(peerId: PeerId, draft: DraftMessage | undefined, isChatDraft: boolean, askedAt?: number) {
    const style = draft?.ai_style;
    if(!style && !isChatDraft) return;
    const changedAt = this.chatStyleChanges.get(peerId);
    if(askedAt !== undefined && changedAt !== undefined && askedAt < changedAt) return;
    // * a push is the newest word: a read asked for before it is older, as with the drafts themselves
    if(askedAt === undefined) this.noteChatStyleChange(peerId);
    this.storeChatStyle(peerId, isEmptyAiComposeStyle(style) ? undefined : style);
  }

  /** Kept here once the server took it, as tdesktop does: until then the chat goes on with what it had */
  public async setChatStyle(peerId: PeerId, request: AiChatStyleRequest | undefined): Promise<SetAiChatStyleResult> {
    try {
      // * the tone is found in its turn too: a change made later waits for this one whole
      const saved = await this.chatStyleQueue.run(peerId, async() => {
        const style = request && await this.getInputChatStyle(request);
        const accepted = await this.apiManager.invokeApi('aicompose.setChatStyle', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          style
        });
        if(!accepted) return false;
        this.noteChatStyleChange(peerId);
        this.storeChatStyle(peerId, style);
        return true;
      });
      return {ok: saved};
    } catch(err) {
      return {ok: false, isToneMissing: isToneInvalid(err as ApiError) || undefined};
    }
  }

  /** Nothing for a request that asks for nothing: the server reads it as none */
  private async getInputChatStyle(request: AiChatStyleRequest): Promise<InputAiComposeStyle.inputAiComposeStyle | undefined> {
    let {tone} = request;
    if(!tone && request.toneNameOrId) {
      const found = await this.findToneByKey(request.toneNameOrId);
      if(!found) throw makeError(TONE_INVALID);
      tone = this.getToneInput(found);
    }

    const style: InputAiComposeStyle.inputAiComposeStyle = {
      _: 'inputAiComposeStyle',
      pFlags: {
        ...(request.emojify && {emojify: true}),
        ...(request.proofRead && {proofread: true})
      },
      tone,
      to_lang: request.translateTo || undefined
    };
    return isEmptyAiComposeStyle(style) ? undefined : style;
  }

  /**
   * By the editor's name for it, in the account's list: loaded when it lacks the tone, or asked anew while it is stale.
   * Another's tone a chat's style names is asked for by the style's own input instead (ComposeMessageWithAiArgs.tone)
   */
  private async findToneByKey(key: string, refreshStale?: boolean) {
    if(!this.tonesMap.has(key) || (refreshStale && this.isStale)) await this.getTones();
    return this.tonesMap.get(key);
  }

  /** The tone an input names, for the editor and the labels: the list's, or another's found by `aicompose.getTone` */
  public async getToneOfInput(input: InputAiComposeTone) {
    await this.getTones();
    return this.findTone(input) ?? (input._ === 'inputAiComposeToneDefault' ? undefined : this.fetchTone(input));
  }

  private findTone(input: InputAiComposeTone): Tone | undefined {
    const key = getInputAiComposeToneKey(input);
    if(key) return this.tonesMap.get(key);
    if(input._ === 'inputAiComposeToneSlug') return this.findToneBySlug(input.slug);
  }

  private findToneBySlug(slug: string): AiComposeTone.aiComposeTone | undefined {
    return this.tones.find((tone): tone is AiComposeTone.aiComposeTone => tone._ === 'aiComposeTone' && tone.slug === slug);
  }

  private storeChatStyle(peerId: PeerId, style: InputAiComposeStyle.inputAiComposeStyle | undefined) {
    if(isSameAiComposeStyle(this.chatStyles[peerId]?.style, style)) return;
    if(style) {
      const tone = style.tone && this.findTone(style.tone);
      this.chatStyles[peerId] = this.describeChatStyle(style, tone);
      if(style.tone && !tone) this.resolveChatStyleTone(peerId, style);
    } else {
      delete this.chatStyles[peerId];
    }

    this.saveChatStyles();
  }

  /** For the labels and the editor: a tone missing from the list may be another's, or one not loaded yet */
  private async resolveChatStyleTone(peerId: PeerId, style: InputAiComposeStyle.inputAiComposeStyle) {
    if(!style.tone) return;
    let tone: Tone | undefined;
    try {
      tone = await this.getToneOfInput(style.tone);
    } catch{}

    if(this.chatStyles[peerId]?.style === style && this.retitleChatStyle(peerId, tone)) this.saveChatStyles();
  }

  /** Whether the chat's style named its tone otherwise */
  private retitleChatStyle(peerId: PeerId, tone: Tone | undefined) {
    const chatStyle = this.chatStyles[peerId];
    if(!tone || !chatStyle || chatStyle.toneTitle === tone.title) return false;
    this.chatStyles[peerId] = this.describeChatStyle(chatStyle.style, tone);
    return true;
  }

  private describeChatStyle(style: InputAiComposeStyle.inputAiComposeStyle, tone: Tone | undefined): AiChatStyle {
    return {style, toneKey: tone && getAiComposeToneKey(tone), toneTitle: tone?.title};
  }

  /** The titles follow the tone list: a tone renamed here or on another device */
  private retitleChatStyles() {
    let changed = false;
    for(const [peerId, {style}] of Object.entries(this.chatStyles)) {
      changed = this.retitleChatStyle(peerId.toPeerId(), style.tone && this.findTone(style.tone)) || changed;
    }

    if(changed) this.saveChatStyles();
  }

  /** The tones an answer brings, with their authors saved; nothing when the list did not change */
  private takeTones(result: AicomposeTones) {
    if(result._ === 'aicompose.tonesNotModified') return;
    this.appUsersManager.saveApiUsers(result.users);
    return result;
  }

  /** Another's tone too (by a link, or as another device's chat style names it) */
  private fetchTone(input: InputAiComposeTone) {
    // * one answer, taken once, for all who asked: many drafts may name the same tone
    return this.apiManager.invokeApiSingleProcess({
      method: 'aicompose.getTone',
      params: {tone: input},
      processResult: (result) => {
        return this.takeTones(result)?.tones.find((tone) => tone._ === 'aiComposeTone') as AiComposeTone.aiComposeTone;
      }
    });
  }

  /**
   * What this client kept by itself before the server kept a chat's style goes there once, where the chat has none.
   * Not a prompt, nor a topic's or a direct-message conversation's own: the server keeps one request for a chat
   */
  private async carryOverKeptStyles(myId: PeerId, kept: State['aiSendStyles']) {
    if(!kept || !Object.keys(kept).length) return;

    try {
      // * every draft there is, so every chat's style there is: what the server has wins
      await this.appDraftsManager.addMissedDialogs();
    } catch{
      return;
    }

    const prefix = myId + ':';
    for(const key in kept) {
      const peerKey = key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
      const request = peerKey && !peerKey.includes('_') ? parseStoredJSON(kept[key]) : undefined;
      const peerId = peerKey?.toPeerId();
      // * nor over a style decided here or on another device meanwhile
      if(peerId !== undefined && isObject(request) && !request.customPrompt && !this.chatStyles[peerId] && !this.chatStyleChanges.has(peerId)) {
        await this.setChatStyle(peerId, request);
      }
    }

    this.appStateManager.pushToState('aiSendStyles', {});
  }

  /** A chat's style decided on the server, by a save or a push: a read asked for before is older */
  private noteChatStyleChange(peerId: PeerId) {
    this.chatStyleChanges.set(peerId, this.appDraftsManager.tickDraftsClock());
  }

  getTones(forceFetch = false) {
    if(!this.isStale && !forceFetch && this.tones.length) return this.tones;

    if(this.fetchingTonesPromise) return this.fetchingTonesPromise;

    return this.fetchingTonesPromise = (async() => {
      // * fresh as of the moment it is asked for: a change told of while it is on the way leaves it stale
      const changes = this.tonesChanges;
      const fetchedResult = await this.fetchTones(this.tonesHash);
      this.isStale = this.tonesChanges !== changes;

      if(!fetchedResult) {
        return this.tones;
      }

      this.tonesHash = fetchedResult.hash;
      this.tonesMap.clear();

      for(const tone of fetchedResult.tones) {
        this.tonesMap.set(getAiComposeToneKey(tone), tone);
      }

      this.tones = fetchedResult.tones;
      this.retitleChatStyles();
      return this.tones;
    })().finally(() => {
      this.fetchingTonesPromise = undefined;
    });
  }

  private markTonesStale() {
    this.isStale = true;
    ++this.tonesChanges;
  }

  protected async fetchTones(hash: number | string) {
    const result = this.takeTones(await this.apiManager.invokeApi('aicompose.getTones', {hash}));
    if(!result) return;

    return {
      tones: result.tones,
      hash: result.hash
    };
  }

  private getToneInput(tone: Tone): InputAiComposeTone {
    if(tone._ === 'aiComposeToneDefault') return getDefaultToneInput(tone.tone);
    return {_: 'inputAiComposeToneID', id: tone.id, access_hash: tone.access_hash};
  }

  async createTone({displayAuthor, emojiId, title, prompt}: CreateToneArgs): Promise<Tone> {
    const createdTone = await this.apiManager.invokeApi('aicompose.createTone', {
      display_author: displayAuthor,
      emoji_id: emojiId,
      title,
      prompt
    });

    this.markTonesStale();
    this.tones.unshift(createdTone);
    if(createdTone._ === 'aiComposeTone') this.tonesMap.set(createdTone.id.toString(), createdTone);

    return createdTone;
  }

  async editTone({toneId, displayAuthor, emojiId, title, prompt}: EditToneArgs) {
    const tone = this.tonesMap.get(toneId.toString());
    if(tone?._ !== 'aiComposeTone') return;

    const updatedTone = await this.apiManager.invokeApi('aicompose.updateTone', {
      tone: this.getToneInput(tone),
      display_author: displayAuthor,
      emoji_id: emojiId,
      title,
      prompt
    });

    this.markTonesStale();
    if(updatedTone._ === 'aiComposeTone') this.tonesMap.set(updatedTone.id.toString(), updatedTone);
    const index = this.tones.findIndex(t => t._ === 'aiComposeTone' && t.id.toString() === toneId.toString());
    if(index !== -1) this.tones[index] = updatedTone;
    this.retitleChatStyles();

    return updatedTone;
  }

  async saveToneById(toneId: string | number, unsave: boolean) {
    const tone = this.tonesMap.get(toneId.toString());
    if(!tone) return;
    await this.saveTone(tone, unsave);
  }

  async saveTone(tone: Tone, unsave: boolean) {
    if(tone._ !== 'aiComposeTone') return;

    await this.apiManager.invokeApi('aicompose.saveTone', {
      tone: this.getToneInput(tone),
      unsave
    });

    if(unsave) {
      this.tones = this.tones.filter(t => t._ !== 'aiComposeTone' || t.id.toString() !== tone.id.toString());
      this.tonesMap.delete(tone.id.toString());
    }

    this.markTonesStale();
  }

  async deleteTone(toneId: string | number) {
    const tone = this.tonesMap.get(toneId.toString());
    if(tone?._ !== 'aiComposeTone') return;

    await this.apiManager.invokeApi('aicompose.deleteTone', {
      tone: this.getToneInput(tone)
    });

    this.tones = this.tones.filter(tone => tone._ !== 'aiComposeTone' || tone.id.toString() !== toneId.toString());
    this.tonesMap.delete(toneId.toString());

    this.markTonesStale();
  }

  async removeSavedTone(toneId: string | number) {
    await this.saveToneById(toneId, true);
  }

  async composeMessageWithAi({
    text,
    richMessage,
    createRichMessage,
    customPrompt,
    toneNameOrId,
    tone: chatStyleTone,
    defaultTone,
    proofRead,
    translateTo,
    emojify
  }: ComposeMessageWithAiArgs): Promise<ComposeMessageWithAiResult> {
    const hasCustomPrompt = !!customPrompt?.trim();
    try {
      let tone: Tone | undefined;
      if(toneNameOrId && !hasCustomPrompt && !chatStyleTone) {
        // tones are not loaded after a reload, and one may have been deleted since, here or on another device (the list is stale then)
        tone = await this.findToneByKey(toneNameOrId, true);
        if(!tone) return {ok: false, isPremiumFlood: false, isToneMissing: true};
      }

      const toneInput: InputAiComposeTone | undefined = hasCustomPrompt && customPrompt ? {
        _: 'inputAiComposeToneSingleUse',
        custom_prompt: customPrompt
      } : chatStyleTone ?? (tone ? this.getToneInput(tone) : defaultTone ? getDefaultToneInput(defaultTone) : undefined);

      if(richMessage || createRichMessage) {
        const inputRichMessage = richMessage ?
          this.appMessagesManager.resolveInputRichMessage(richMessage) :
          undefined;
        if(inputRichMessage) await this.appMessagesManager.assertRichMessage(inputRichMessage);
        const invoke = async() => {
          if(inputRichMessage && translateTo && !toneInput && !proofRead && !emojify) {
            const translated = await this.apiManager.invokeApi('messages.translateRichMessage', {
              text: [inputRichMessage],
              to_lang: translateTo
            });
            return translated.result[0];
          }

          const composed = await this.apiManager.invokeApi('messages.composeRichMessageWithAI', {
            text: inputRichMessage,
            emojify,
            translate_to_lang: translateTo,
            tone: toneInput,
            proofread: proofRead
          });
          return composed.result;
        };
        const resultRichMessage = inputRichMessage ?
          await this.appMessagesManager.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke) :
          await invoke();
        resultRichMessage.documents = (resultRichMessage.documents || [])
        .map((document) => this.appDocsManager.saveDoc(document))
        .filter((document): document is NonNullable<typeof document> => !!document);
        resultRichMessage.photos = (resultRichMessage.photos || [])
        .map((photo) => this.appPhotosManager.savePhoto(photo))
        .filter((photo): photo is NonNullable<typeof photo> => !!photo);

        return {
          ok: true,
          data: {
            resultText: flattenRichMessageSummary(resultRichMessage),
            resultRichMessage
          }
        };
      }

      const result = await this.apiManager.invokeApi('messages.composeMessageWithAI', {
        text: {...text, entities: this.appMessagesManager.getInputEntities(text.entities) ?? []},
        emojify,
        translate_to_lang: translateTo,
        tone: toneInput,
        proofread: proofRead
      });

      return {
        ok: true,
        data: {
          resultText: result.result_text,
          diffText: result.diff_text
        }
      };
    } catch(e) {
      const error = e as ApiError;
      const isToneAsked = !!(toneNameOrId || chatStyleTone) && !hasCustomPrompt;
      return {
        ok: false,
        isPremiumFlood: error?.type === 'AICOMPOSE_FLOOD_PREMIUM',
        isToneMissing: isToneInvalid(error) || (isToneAsked && error?.type === TASK_MISSING) || undefined
      };
    }
  }

  async getToneBySlug(toneSlug: string) {
    if(!this.isStale) {
      const tone = this.findToneBySlug(toneSlug);
      if(tone) return tone;
    }

    return this.fetchTone({_: 'inputAiComposeToneSlug', slug: toneSlug});
  }

  fetchExample(tone: AiComposeTone.aiComposeTone, exampleNum: number) {
    return this.apiManager.invokeApi('aicompose.getToneExample', {
      tone: {
        _: 'inputAiComposeToneID',
        id: tone.id,
        access_hash: tone.access_hash
      },
      num: exampleNum
    });
  }
}
