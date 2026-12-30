import {BLANK_CHARACTER_REG_EXP, INVISIBLE_CHARACTER_REG_EXP, SITE_HASHTAGS} from '.';
import buildURLHash from '@helpers/buildURLHash';
import copy from '@helpers/object/copy';
import {MessageEntity} from '@layer';
import encodeSpoiler from '@lib/richTextProcessor/encodeSpoiler';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import setExternalToAnchor, {getElectronHelpers} from '@helpers/electronHelpers';
import wrapUrl, {UNDRAWN_TEXT_ANCHOR_ATTRIBUTE} from '@lib/richTextProcessor/wrapUrl';
import {getEmojiImageUrl, isEmojiNative} from '@lib/richTextProcessor/emojiImage';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import IS_CUSTOM_EMOJI_SUPPORTED from '@environment/customEmojiSupport';
import BOM from '@helpers/string/bom';
import wrapTelegramUrlToAnchor from '@lib/richTextProcessor/wrapTelegramUrlToAnchor';
import {IS_FIREFOX} from '@environment/userAgent';
import CustomEmojiElement, {CustomEmojiElements} from '@lib/customEmoji/element';
import {CustomEmojiRendererElementOptions, CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import {setDirection} from '@helpers/dom/setInnerHTML';
import I18n, {i18n} from '@lib/langPack';
import {createCodeHeaderButton} from '@helpers/dom/codeBlockClick';
import {highlightCode, resolveCodeLanguage} from '@/codeLanguages';
import callbackify from '@helpers/callbackify';
import sequentialDom from '@helpers/sequentialDom';
import findIndexFrom from '@helpers/array/findIndexFrom';
import {observeResize} from '@components/resizeObserver';
import DotRenderer from '@components/dotRenderer';
import Icon from '@components/icon';
import isSuspiciousUrl from '@helpers/string/isSuspiciousUrl';
import isWhitelistedUrl, {isMaskedUrlTrusted} from '@lib/richTextProcessor/isWhitelistedUrl';
import {createRoot, createRenderEffect, onCleanup, untrack} from 'solid-js';
import formatFormattedDate from '@helpers/date/formatFormattedDate';
import formatRelativeTime from '@helpers/date/formatRelativeTime';
import {MAX_TIMEOUT} from '@lib/constants';
import {getServerTime} from '@stores/serverTime';
import filterDisabledEntities, {markMessageLinkEntity} from '@lib/richTextProcessor/filterDisabledEntities';
import {RICH_TEXT_BUTTON_SELECTOR, setRichTextButton} from '@lib/richTextProcessor/richTextButtons';
import {TEXT_LINK_ATTRIBUTE} from '@helpers/dom/linkPress';
import type {Middleware} from '@helpers/middleware';
import replaceNonNumber from '@helpers/string/replaceNonNumber';

export type WrapRichTextOptions = Partial<{
  entities: MessageEntity[],
  contextSite: string,
  highlightUsername: string,
  noLinks: boolean,
  noNavigation: boolean,
  noLinebreaks: boolean,
  noCommands: boolean,
  // Streamed reveals use this to retain code block formatting without queuing syntax highlighting on each frame.
  noCodeHighlight: boolean,
  wrappingDraft: boolean,
  noTextFormat: boolean,
  passEntities: Partial<{
    [_ in MessageEntity['_']]: boolean
  }>,
  maxMediaTimestamp: number,
  noEncoding: boolean,
  isSelectable: boolean,
  whitelistedDomains?: string[],
  passMaskedLinks?: boolean,
  disabledEntities?: ReadonlySet<MessageEntity['_']>,
  onEntitiesDisabled?: () => void,

  contextHashtag?: string,

  nasty?: {
    i: number,
    usedLength: number,
    text: string,
    lastEntity?: MessageEntity
  },
  voodoo?: boolean,
  customEmojis?: Map<DocId, CustomEmojiElements>,
  customWraps?: Set<HTMLElement>,
  ignoreNextIndex?: number,
  doubleLinebreak?: number
  textColor?: WrapSomethingOptions['textColor'],
  richButtonCustomEmojiRenderer?: (button: HTMLElement, middleware: Middleware) => CustomEmojiRendererElement | undefined,
  // a custom emoji of the same document on the same renderer is moved into the new text, taken ones removed from the lists: a new element reloads and leaves its place blank for a few frames
  reuseCustomEmojis?: Map<DocId, CustomEmojiElement[]>
}> & CustomEmojiRendererElementOptions;

export const ENTITY_ELEMENT_MAP: WeakMap<HTMLElement, MessageEntity> = new WeakMap();

// Text that always runs left to right (a link, an address, a number, a command, a @username) is isolated so a right-to-left line around it does not turn its punctuation around.
const ENTITY_DIRECTIONS: {[type in MessageEntity['_']]?: 'ltr' | 'auto'} = {
  messageEntityUrl: 'ltr',
  messageEntityEmail: 'ltr',
  messageEntityPhone: 'ltr',
  messageEntityBankCard: 'ltr',
  messageEntityBotCommand: 'ltr',
  messageEntityMention: 'ltr',
  messageEntityCashtag: 'ltr',
  messageEntityHashtag: 'auto'
};

// A custom emoji and a rich text's picture are drawn as images, a spoiler's text hidden, an inline button's text is the label of a control of its own, not of the link around it.
const UNDRAWN_TEXT_ENTITY_TYPES: ReadonlySet<MessageEntity['_']> = new Set([
  'messageEntityCustomEmoji',
  'messageEntitySpoiler',
  'messageEntityRichButton'
]);

function isFormattedDateDrawn(entity: MessageEntity.messageEntityFormattedDate) {
  return !!Object.keys(entity.pFlags).length;
}

function hasUndrawnText(entities: MessageEntity[], index: number, end: number) {
  for(let i = index + 1; i < entities.length; ++i) {
    const entity = entities[i];
    if(entity.offset === undefined || entity.offset >= end) {
      break;
    }
    if(UNDRAWN_TEXT_ENTITY_TYPES.has(entity._) || (entity._ === 'messageEntityFormattedDate' && isFormattedDateDrawn(entity))) {
      return true;
    }
  }

  return false;
}

function isDrawnAsItself(entities: MessageEntity[], index: number, end: number, text: string, characters = INVISIBLE_CHARACTER_REG_EXP) {
  return !hasUndrawnText(entities, index, end) && !characters.test(text);
}

function createMarkupFormatting(formatting: string, element = document.createElement('span')) {
  const str = 'markup-' + formatting;
  element.style.fontFamily = str;
  element.classList.add('is-markup');
  element.dataset.markup = str;
  return element;
}

type QuoteFold = {scrollHeight: number, isExpanded: boolean};

/** `box`: the quote's content box, as its resize observer last saw it */
function readQuoteFold(target: HTMLElement, box: DOMRectReadOnly): QuoteFold | undefined {
  if((target as any).ignoreQuoteResize) {
    if(Date.now() < (target as any).ignoreQuoteResize) {
      return;
    }

    delete (target as any).ignoreQuoteResize;
  }

  const scrollHeight = target.scrollHeight;
  if(!scrollHeight) {
    return;
  }

  const padding = box.bottom - box.height + box.top;
  const margin = 0;
  const diff = scrollHeight - padding - margin - Math.floor(box.height);
  return {scrollHeight, isExpanded: diff <= 1};
}

function writeQuoteFold(target: HTMLElement, fold: QuoteFold) {
  target.style.setProperty('--quote-max-height', fold.scrollHeight + 'px');
  target.classList.toggle('is-truncated', !fold.isExpanded);
}

function measureQuoteFold(target: HTMLElement, box: DOMRectReadOnly) {
  const fold = readQuoteFold(target, box);
  if(fold) writeQuoteFold(target, fold);
}

/** `content`: what the quote holds, when it can grow by itself (a rich quote's details opening) */
export function makeQuoteCollapsable(element: HTMLElement, content?: HTMLElement) {
  element.classList.add('quote-like-collapsable');

  // it only has to take the press: the host's click on the quote (`onQuoteClick`) folds and unfolds it
  const collapseButton = document.createElement('button');
  collapseButton.type = 'button';
  collapseButton.classList.add('quote-like-icon', 'quote-like-collapse');
  collapseButton.setAttribute('aria-label', I18n.format('Chat.Quote.FullText', true));
  collapseButton.setAttribute('aria-expanded', 'false');
  element.append(collapseButton);

  let box: DOMRectReadOnly | undefined;
  const unobserve = observeResize(element, (entry) => {
    box = entry.contentRect;
    measureQuoteFold(element, box);
  });
  // * content that grows (a photo loading, details opening, a streamed block) does not resize a quote held to a
  // * height, folded or unfolded: it is measured again as the content changes — in the next frame, reads before
  // * writes: the quote's height written while the content's resize is delivered would be its parent's change the
  // * browser cannot deliver in that pass ("ResizeObserver loop completed with undelivered notifications")
  let measuringLater = false;
  const measureLater = () => {
    if(measuringLater) return;
    measuringLater = true;
    let fold: QuoteFold | undefined;
    void sequentialDom.measure(() => {
      measuringLater = false;
      fold = box && readQuoteFold(element, box);
    });
    void sequentialDom.mutate(() => fold && writeQuoteFold(element, fold));
  };
  const unobserveContent = content && observeResize(content, measureLater);
  return () => {
    unobserve();
    unobserveContent?.();
  };
}

/** A text spoiler that never opens in place (`noTextFormat`): dust over the lines `content` takes, `content` itself hidden by the caller. */
export function createBluffTextSpoiler(content: Node[], textColor?: WrapRichTextOptions['textColor']) {
  const element = document.createElement('span');
  element.className = 'bluff-spoiler';
  const canvas = document.createElement('canvas');
  canvas.className = 'bluff-spoiler-canvas';
  element.append(...content, canvas);
  DotRenderer.attachBluffTextSpoilerTarget(element, textColor);
  return element;
}

export default function wrapRichText(text: string, options: WrapRichTextOptions = {}) {
  const fragment = document.createDocumentFragment();
  if(!text) {
    return fragment;
  }

  const disabledEntities = options.disabledEntities;
  if(disabledEntities && !options.nasty) {
    const entities = options.entities ?? parseEntities(text);
    options.entities = filterDisabledEntities(entities, disabledEntities);
    if(options.entities.length !== entities.length) {
      options.onEntitiesDisabled?.();
    }
  }

  const nasty = options.nasty ??= {
    i: 0,
    usedLength: 0,
    text
  };

  const askBeforeOpening = (element: HTMLElement, masked: boolean) => {
    if(masked && !options.passMaskedLinks && !options.wrappingDraft) {
      element.setAttribute('onclick', 'showMaskedAlert(this)');
    }
  };

  const wrapSomething = (wrapElement: HTMLElement, noFiller?: boolean) => {
    const element = document.createElement('span');
    if(options.wrappingDraft) {
      element.contentEditable = 'false';
    }
    element.classList.add('input-something');
    element.append(wrapElement);

    fragment.append(element);

    wrapElement.classList.add('input-selectable');
    !noFiller && wrapElement.append(createCustomFiller(true));

    customWraps.add(element);

    return element;
  };

  options.isSelectable ||= options.wrappingDraft;

  const customEmojis = options.customEmojis ??= new Map() as Map<DocId, CustomEmojiElements>;
  const customWraps = options.customWraps ??= new Set();

  const entities = options.entities ??= parseEntities(nasty.text);

  const passEntities = options.passEntities ??= {};
  const contextSite = options.contextSite ??= 'Telegram';
  const contextExternal = contextSite !== 'Telegram';

  const skipEmojiInside = (endOffset: number) => {
    let nextEntity = entities[nasty.i + 1];
    while(nextEntity?._ === 'messageEntityEmoji' && nextEntity.offset !== undefined && nextEntity.offset < endOffset) {
      ++nasty.i;
      nasty.lastEntity = nextEntity;
      nasty.usedLength += nextEntity.length ?? 0;
      nextEntity = entities[nasty.i + 1];
    }

    return nextEntity;
  };

  const textLength = nasty.text.length;
  const length = entities.length;
  for(; nasty.i < length; ++nasty.i) {
    let entity = entities[nasty.i];
    const startOffset = entity.offset ?? 0;
    let entityLength = entity.length ?? 0;

    // TODO: consider about moving it to other function
    if(startOffset >= textLength) {
      if(entity._ !== 'messageEntityCaret') {
        continue;
      }
    } else if((startOffset + entityLength) > textLength) {
      entity = copy(entity);
      entityLength = entity.length = textLength - startOffset;
    }

    if(entityLength) {
      nasty.lastEntity = entity;
    }

    let nextEntity: MessageEntity | undefined = entities[nasty.i + 1];

    const endOffset = startOffset + entityLength;
    const endPartOffset = Math.min(endOffset, nextEntity?.offset ?? endOffset);
    const fullEntityText = nasty.text.slice(startOffset, endOffset);
    const sliced = nasty.text.slice(startOffset, endPartOffset);
    let partText = sliced;

    if(nasty.usedLength < startOffset) {
      fragment.append(nasty.text.slice(nasty.usedLength, startOffset));
    }

    nasty.usedLength = endPartOffset;

    let element: HTMLElement | undefined,
      property: 'alt' | undefined,
      usedText = false,
      processingBlockElement = false,
      direction = ENTITY_DIRECTIONS[entity._],
      directedAfterContent: HTMLElement | undefined;
    switch(entity._) {
      case 'messageEntityBold': {
        if(!options.noTextFormat) {
          if(options.wrappingDraft) {
            element = createMarkupFormatting('bold');
          } else {
            element = document.createElement('strong');
          }
        }

        break;
      }

      case 'messageEntityItalic': {
        if(!options.noTextFormat) {
          if(options.wrappingDraft) {
            element = createMarkupFormatting('italic');
          } else {
            element = document.createElement('em');
          }
        }

        break;
      }

      case 'messageEntityStrike': {
        if(options.wrappingDraft) {
          element = createMarkupFormatting('strikethrough');
        } else {
          element = document.createElement('del');
        }

        break;
      }

      case 'messageEntityUnderline': {
        if(options.wrappingDraft) {
          element = createMarkupFormatting('underline');
        } else if(!options.noTextFormat) {
          element = document.createElement('u');
        }

        break;
      }

      case 'messageEntityPre':
      case 'messageEntityCode': {
        const entityLanguage = (entity as MessageEntity.messageEntityPre).language;
        if(options.wrappingDraft) {
          element = createMarkupFormatting('monospace');
          if(entityLanguage) {
            element.dataset.language = entityLanguage;
          }
        } else if(entity._ === 'messageEntityPre' && !options.noTextFormat) {
          const container = document.createElement('pre');
          const content = document.createElement('div');
          content.classList.add('code-content');
          // code reads left to right in any language; the header and the stripe follow the UI
          content.dir = 'ltr';
          const codeElement = element = document.createElement('code');
          codeElement.classList.add('code-code');
          fragment.append(container);
          content.append(codeElement);

          container.classList.add('quote-like', 'quote-like-border', 'code');

          const language = resolveCodeLanguage(entityLanguage);

          const header = document.createElement('div');
          header.classList.add('code-header');
          const headerName = document.createElement('span');
          headerName.classList.add('code-header-name');
          headerName.append(language?.name || i18n('CopyCode'));
          header.append(
            headerName,
            createCodeHeaderButton('menu', 'code-header-toggle-wrap', 'Chat.Code.ToggleWrap'),
            createCodeHeaderButton('copy_alt', 'code-header-copy', 'Copy')
          );

          container.append(header, content);

          // * a language nobody knows is no Auto: such code is left as it is
          const result = !options.noCodeHighlight && (language || !entityLanguage) &&
            highlightCode(fullEntityText, language);
          result && callbackify(result, (highlight) => {
            if(highlight && (!options.middleware || options.middleware())) {
              codeElement.innerHTML = highlight.html;
            }
          });

          usedText = true;
          if(!result || result instanceof Promise) {
            codeElement.textContent = fullEntityText;
          }

          let lastInnerEntityIndex = findIndexFrom(entities, (n) => n.offset !== undefined && n.offset >= endOffset, nasty.i + 1);
          if(lastInnerEntityIndex === -1) lastInnerEntityIndex = entities.length - 1;
          else lastInnerEntityIndex -= 1;
          nasty.i = lastInnerEntityIndex;
          nasty.usedLength = endOffset;
          nasty.lastEntity = entities[lastInnerEntityIndex];
          nextEntity = undefined;
          processingBlockElement = true;
        } else if(!options.noTextFormat) {
          element = document.createElement('code');
          element.classList.add('monospace-text');
        }

        break;
      }

      case 'messageEntityHighlight': {
        element = document.createElement('i');
        element.className = 'text-highlight';
        break;
      }

      case 'messageEntitySubscript': {
        element = document.createElement('sub');
        break;
      }

      case 'messageEntitySuperscript': {
        element = document.createElement('sup');
        break;
      }

      case 'messageEntityRichButton': {
        if(!entity.button) {
          break;
        }
        element = document.createElement('span');
        if(entity.button.type._ !== 'inlineButtonTypeUrl') {
          element.setAttribute('role', 'button');
        }
        setRichTextButton(element, entity.button);
        break;
      }

      case 'messageEntityIcon': {
        if(!entity.icon) {
          break;
        }
        nextEntity = skipEmojiInside(endOffset);
        element = document.createElement('span');
        const text = document.createElement('span');
        text.className = 'sr-only';
        text.textContent = fullEntityText;
        element.append(Icon(entity.icon, 'inline-icon'), text);
        usedText = true;
        break;
      }

      case 'messageEntityAnchor': {
        element = document.createElement('span');
        if(entity.name) {
          element.id = entity.name;
        }
        if((entity as MessageEntity & {richTextReference?: boolean}).richTextReference) {
          element.classList.add('tg-reference');
        }
        break;
      }

      case 'messageEntityPhone': {
        if(!(options.noLinks && !passEntities[entity._])) {
          const target = (entity as MessageEntity & {richTextTarget?: string}).richTextTarget || fullEntityText;
          element = document.createElement('a');
          element.classList.add('phone-url');
          (element as HTMLAnchorElement).href = 'tel:' + target;
          const masked = replaceNonNumber(target) !== replaceNonNumber(fullEntityText) || !isDrawnAsItself(entities, nasty.i, endOffset, fullEntityText);
          askBeforeOpening(element, masked);
          // a link to call, as before, while nothing handles it: with no menu a press would only throw
          if(!masked && !options.wrappingDraft && (window as any).onPhoneClick) {
            element.setAttribute('aria-haspopup', 'menu');
            element.setAttribute('aria-expanded', 'false');
            element.setAttribute('onclick', 'onPhoneClick(this, event)');
          }
        }
        break;
      }

      case 'messageEntityBankCard': {
        if(!(options.noLinks && !passEntities[entity._]) && !options.wrappingDraft) {
          element = document.createElement('a');
          element.classList.add('bank-card');
          (element as HTMLAnchorElement).href = '#';
          element.dataset.bankCard = fullEntityText;
          element.setAttribute('aria-haspopup', 'menu');
          element.setAttribute('aria-expanded', 'false');
          element.setAttribute('onclick', 'onBankCardClick(this, event)');
        }
        break;
      }

      // plain text while nothing handles it: the menu's handler is there only once the wallet is released (lib/wallet/release)
      case 'messageEntityTonAddress': {
        if(!options.noLinks && (window as any).openTonAddress) {
          element = document.createElement('a');
          element.classList.add('ton-address');
          (element as HTMLAnchorElement).href = 'tg://sendgrams?to=' + encodeURIComponent(fullEntityText);
          if(!contextExternal) {
            element.setAttribute('onclick', 'openTonAddress(this)');
            element.setAttribute('aria-haspopup', 'menu');
          }
        }

        break;
      }

      case 'messageEntityBotCommand': {
        // a press sends the command in the user's name: never one that is not the text it shows
        if(!options.noLinks && passEntities[entity._] && isDrawnAsItself(entities, nasty.i, endOffset, fullEntityText)) {
          let command = fullEntityText.slice(1);
          let bot: string | undefined;
          let atPos: number;
          if((atPos = command.indexOf('@')) !== -1) {
            bot = command.slice(atPos + 1);
            command = command.slice(0, atPos);
          }

          element = document.createElement('a');
          (element as HTMLAnchorElement).href = 'tg://bot_command?command=' + encodeURIComponent(command) + (bot ? '&bot=' + encodeURIComponent(bot) : '');
          if(!contextExternal) {
            element.setAttribute('onclick', 'execBotCommand(this)');
          }
        }

        break;
      }

      case 'messageEntityCustomEmoji': {
        if(!IS_CUSTOM_EMOJI_SUPPORTED) {
          break;
        }

        nextEntity = skipEmojiInside(endOffset);

        const customEmojiElement = element = CustomEmojiElement.create(entity.document_id);
        const {docId} = customEmojiElement;
        let set = customEmojis.get(docId);
        if(!set) customEmojis.set(docId, set = new Set());
        set.add(customEmojiElement);
        customEmojiElement.dataset.stickerEmoji = fullEntityText;

        if(entity.w) {
          customEmojiElement.classList.add('custom-emoji-custom-sized');
          customEmojiElement.style.setProperty('--width', entity.w + 'px');
          customEmojiElement.style.setProperty('--height', entity.h + 'px');
        }

        if(options.wrappingDraft) {
          element = document.createElement('img');
          (element as HTMLImageElement).alt = fullEntityText;
          for(const i in customEmojiElement.dataset) {
            element.dataset[i] = customEmojiElement.dataset[i];
          }
          (element as any).customEmojiElement = customEmojiElement;
          customEmojiElement.placeholder = element as HTMLImageElement;
          element.classList.add('custom-emoji-placeholder');
          (element as HTMLImageElement).src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAAtJREFUGFdjYAACAAAFAAGq1chRAAAAAElFTkSuQmCC';
          property = 'alt';
          break;
        }

        if(options.isSelectable) {
          element = wrapSomething(element, !!options.customEmojiRenderer);
        }

        property = 'alt';
        break;
      }

      case 'messageEntityEmoji': {
        if(!entity.unicode) {
          break;
        }
        const isSupported = isEmojiNative(entity.unicode);

        if(!isSupported) {
          element = document.createElement('img');
          (element as HTMLImageElement).src = getEmojiImageUrl(entity.unicode);
          property = 'alt';
          element.className = 'emoji emoji-image';
        } else if(!options.wrappingDraft) {
          element = document.createElement('span');
          element.className = 'emoji emoji-native';
        }

        break;
      }

      case 'messageEntityCaret': {
        element = document.createElement('span');
        element.className = 'composer-sel';
        break;
      }

      case 'messageEntityLinebreak': {
        // In a draft, the blockquote boundary itself supplies the separator.
        if(options.ignoreNextIndex === nasty.i || (options.wrappingDraft && !options.noTextFormat && nextEntity?._ === 'messageEntityBlockquote' && nextEntity.offset === endOffset)) {
          usedText = true;
        } else if(options.wrappingDraft && IS_FIREFOX) {
          element = document.createElement('br');
          usedText = true;
        }

        if(options.doubleLinebreak === nasty.i) {
          options.doubleLinebreak = undefined;
          (element || fragment).append('\n\n');
          usedText = true;
        }

        break;
      }

      case 'messageEntityUrl':
      case 'messageEntityTextUrl': {
        if(!(options.noLinks && !passEntities[entity._])) {
          let url: string = (entity as MessageEntity.messageEntityTextUrl).url || fullEntityText;
          let masked = false;
          let onclick: string | undefined;

          const wrapped = wrapUrl(url, (entity as MessageEntity.messageEntityTextUrl).safe);
          url = wrapped.url;
          onclick = wrapped.onclick;

          if(options.whitelistedDomains && !isWhitelistedUrl(url, options.whitelistedDomains)) {
            break;
          }

          if(entity._ === 'messageEntityTextUrl') {
            if(nextEntity?._ === 'messageEntityUrl' &&
              nextEntity.length === entity.length &&
              nextEntity.offset === entity.offset) {
              nasty.lastEntity = nextEntity;
              ++nasty.i;
            }

            if(url !== fullEntityText) {
              masked = !isMaskedUrlTrusted(url);
            } else {
              masked = isSuspiciousUrl(url);
            }

            if(url === fullEntityText) {
              direction = ENTITY_DIRECTIONS.messageEntityUrl;
            }
          } else {
            masked = isSuspiciousUrl(url);
          }

          // the address is the text but not all of it is drawn as such: a link with a handler of its own asks by its anchor (addAnchorListener), whatever host the server vouches for
          const drawnAsItself = isDrawnAsItself(entities, nasty.i, endOffset, fullEntityText, BLANK_CHARACTER_REG_EXP);
          if(!masked && !drawnAsItself && !isMaskedUrlTrusted(url)) {
            masked = true;
          }

          const currentContext = !!onclick;
          if(
            !onclick &&
            masked &&
            !currentContext &&
            !options.passMaskedLinks
          ) {
            onclick = 'showMaskedAlert';
          }

          if(options.wrappingDraft) {
            onclick = undefined;
          }

          element = document.createElement('a');
          element.className = 'anchor-url';
          (element as HTMLAnchorElement).href = url;

          if(!currentContext) {
            (getElectronHelpers() ? setExternalToAnchor : setBlankToAnchor)(element as HTMLAnchorElement);
          }

          if(onclick) {
            element.setAttribute('onclick', onclick + '(this)');
          }

          if(!drawnAsItself) {
            element.setAttribute(UNDRAWN_TEXT_ANCHOR_ATTRIBUTE, '');
          }
        }

        break;
      }

      case 'messageEntityEmail': {
        if(!options.noLinks && !passEntities[entity._]) {
          const target = (entity as MessageEntity & {richTextTarget?: string}).richTextTarget || fullEntityText;
          element = document.createElement('a');
          (element as HTMLAnchorElement).href = 'mailto:' + target;
          setBlankToAnchor(element as HTMLAnchorElement);
          askBeforeOpening(element, target.trim().toLowerCase() !== fullEntityText.trim().toLowerCase() || !isDrawnAsItself(entities, nasty.i, endOffset, fullEntityText.trim(), BLANK_CHARACTER_REG_EXP));
        }

        break;
      }

      case 'messageEntityCashtag':
      case 'messageEntityHashtag': {
        const contextUrl = !options.noLinks && SITE_HASHTAGS[contextSite];
        if(contextUrl) {
          const tag = fullEntityText.slice(1);
          const linkTag = entity._ === 'messageEntityCashtag' ? '$' + tag : tag;
          element = document.createElement('a');
          element.className = 'anchor-hashtag';
          (element as HTMLAnchorElement).href = contextUrl.replace('{1}', encodeURIComponent(linkTag));
          if(contextExternal) {
            setBlankToAnchor(element as HTMLAnchorElement);
          } else {
            element.setAttribute('onclick', 'searchByHashtag(this)');
          }
        }

        break;
      }

      case 'messageEntityMentionName': {
        if(!(options.noLinks && !passEntities[entity._])) {
          element = document.createElement('a');
          (element as HTMLAnchorElement).href = buildURLHash('' + entity.user_id);
          element.className = 'follow';
          element.dataset.follow = '' + entity.user_id;
        }

        break;
      }

      case 'messageEntityMention': {
        if(!options.noLinks && isDrawnAsItself(entities, nasty.i, endOffset, fullEntityText)) {
          const username = fullEntityText.slice(1);

          element = wrapTelegramUrlToAnchor('t.me/' + username);
          element.className = 'mention';
        }

        break;
      }

      case 'messageEntitySpoiler': {
        if(options.noTextFormat) {
          const encoded = encodeSpoiler(nasty.text, entity);
          nasty.text = encoded.text;
          partText = encoded.entityText;
          if(endPartOffset !== endOffset) {
            nasty.usedLength += endOffset - endPartOffset;
          }
          let n: MessageEntity;
          for(; n = entities[nasty.i + 1], n && n.offset !== undefined && n.offset < endOffset;) {
            ++nasty.i;
            nasty.lastEntity = n;
            nextEntity = entities[nasty.i + 1];
          }

          if(!IS_FIREFOX) { // Firefox has very poor performance when drawing on canvas
            element = createBluffTextSpoiler(partText.split('').map((encodedLetter) => {
              const letter = document.createElement('span');
              letter.className = 'bluff-spoiler-letter';
              letter.textContent = encodedLetter;
              return letter;
            }), options.textColor);
            fragment.append(element);

            usedText = true;
          }
        } else if(options.wrappingDraft) {
          element = createMarkupFormatting('spoiler');
        } else {
          const container = document.createElement('span');
          container.className = 'spoiler';
          element = document.createElement('span');
          element.className = 'spoiler-text';
          element.textContent = partText;
          usedText = true;
          container.append(element);
          fragment.append(container);

          container[`on${CLICK_EVENT_NAME}`] = (window as any).onSpoilerClick;
        }

        break;
      }

      case 'messageEntityTimestamp': {
        if(!options.maxMediaTimestamp || entity.time === undefined || entity.time > options.maxMediaTimestamp) {
          break;
        }

        element = document.createElement('a');
        element.classList.add('timestamp');
        element.dataset.timestamp = '' + entity.time;
        (element as HTMLAnchorElement).href = '#';
        element.setAttribute('onclick', 'setMediaTimestamp(this)');

        if(options.maxMediaTimestamp === Infinity) {
          element.classList.add('is-disabled');
        }

        break;
      }

      case 'messageEntityFormattedDate': {
        if(options.noTextFormat) {
          break;
        }

        const dateElement = element = document.createElement('span');
        if(options.wrappingDraft) {
          createMarkupFormatting('date', dateElement);
          dateElement.dataset.date = '' + entity.date;
        } else {
          dateElement.classList.add('formatted-date');
          dateElement.setAttribute('onclick', 'onFormattedDateClick(this, event)');
          dateElement.setAttribute(TEXT_LINK_ATTRIBUTE, '');
        }

        ENTITY_ELEMENT_MAP.set(dateElement, entity);

        if(isFormattedDateDrawn(entity) && !options.wrappingDraft) {
          usedText = true;
          dateElement.dataset.originalText = fullEntityText;
          // a text node of its own, set anew: the plate in it (helpers/dom/linkPress.ts) must stay
          const textNode = document.createTextNode('');
          dateElement.append(textNode);
          const updateText = (text: string) => {
            dateElement.dataset.fakeText = text;
            textNode.data = text;
          };
          if(entity.pFlags.relative) {
            const intl = new I18n.IntlElement({element: dateElement});
            const updateRelativeText = () => {
              const result = formatRelativeTime(entity.date, getServerTime());
              updateText(I18n.format(result.key, true, result.args));
              return result.updateInterval;
            };
            // A language refresh must not restart the countdown or subscribe the caller to the clock.
            intl.update = () => untrack(updateRelativeText);

            const {middleware} = options;
            if(middleware) {
              createRoot((dispose) => {
                // A queued effect would run after fragment.normalize() has removed the empty text node.
                createRenderEffect(() => {
                  let timerId: ReturnType<typeof setTimeout>;
                  const tick = () => {
                    timerId = setTimeout(tick, Math.min(updateRelativeText(), MAX_TIMEOUT));
                  };
                  tick();
                  onCleanup(() => clearTimeout(timerId));
                });
                middleware.onClean(dispose);
              });
            } else {
              intl.update();
            }
          } else {
            const intl = entity.pFlags.short_time || entity.pFlags.long_time ?
              new I18n.IntlDateElement({element: dateElement, options: {}}) :
              new I18n.IntlElement({element: dateElement});
            intl.update = () => updateText(formatFormattedDate(entity.date, entity.pFlags));
            intl.update();
          }
        }

        break;
      }

      case 'messageEntityBlockquote': {
        if(options.noTextFormat) {
          break;
        }

        if(options.wrappingDraft) {
          element = createMarkupFormatting('quote');

          if(entity.pFlags?.collapsed) {
            element.dataset.collapsed = '1';
          }
        } else {
          element = document.createElement('blockquote');
          element.classList.add('quote', 'quote-block');

          // a host with no middleware has nothing to take the resize observer down and no click to open the quote: it is drawn in full
          if(entity.pFlags?.collapsed && options.middleware) {
            const dispose = makeQuoteCollapsable(element);
            options.middleware.onClean(dispose);
          }
        }

        element.classList.add(
          'quote-like',
          'quote-like-border',
          'quote-like-icon',
          'input-collapsible-quote'
        );
        directedAfterContent = element;

        processingBlockElement = true;
        break;
      }

      case 'messageEntityDiffInsert':
        element = document.createElement('span');
        element.classList.add('markup-diff-insert');
        break;

      case 'messageEntityDiffDelete':
        element = document.createElement('span');
        element.classList.add('markup-diff-delete');
        break;

      case 'messageEntityDiffReplace': {
        const container = document.createElement('span');
        fragment.appendChild(container);

        const deleted = document.createElement('span');
        deleted.classList.add('markup-diff-delete');
        deleted.textContent = entity.old_text;

        const inserted = document.createElement('span');
        inserted.classList.add('markup-diff-insert');

        container.append(deleted, inserted);
        element = inserted;
        break;
      }
    }

    if(element) markMessageLinkEntity(element, entity);

    if(element && !options.wrappingDraft && direction) {
      element.dir = direction;
    }

    if(processingBlockElement) {
      let foundNextLinebreakIndex = -1;
      for(let i = nasty.i; i < length; ++i) {
        const n = entities[i];
        if(n._ === 'messageEntityLinebreak' && n.offset !== undefined && n.offset >= endOffset) {
          foundNextLinebreakIndex = i;
          break;
        }
      }

      if(foundNextLinebreakIndex !== -1 && nasty.text.slice(endOffset, entities[foundNextLinebreakIndex].offset).trim()) {
        foundNextLinebreakIndex = -1;
      }

      if(!options.wrappingDraft && endOffset < nasty.text.length) {
        if(element && !element.parentElement) {
          const container = document.createElement('div');
          container.append(element);
          fragment.append(container);
        }

        if(nasty.text[endOffset - 1] === '\n') {
          let lastInnerLinebreakIndex = -1;
          for(let i = nasty.i; i < length; ++i) {
            const n = entities[i];
            if(n.offset !== undefined && n.offset >= endOffset) {
              break;
            }

            if(n._ === 'messageEntityLinebreak') {
              lastInnerLinebreakIndex = i;
            }
          }

          if(lastInnerLinebreakIndex !== -1) {
            options.ignoreNextIndex = lastInnerLinebreakIndex;
          }
        } else if(foundNextLinebreakIndex !== -1) {
          options.ignoreNextIndex = foundNextLinebreakIndex;
        }
      }

      if(options.wrappingDraft && foundNextLinebreakIndex !== -1) {
        options.ignoreNextIndex = foundNextLinebreakIndex;
      }
    }

    if(!usedText && partText) {
      if(element) {
        if(property) {
          // @ts-ignore
          element[property] = partText;
        } else {
          element.append(partText);
        }
      } else {
        fragment.append(partText);
      }
    }

    if(element && !element.parentNode) {
      fragment.append(element);
    }

    while(nextEntity && nextEntity.offset !== undefined && nextEntity.offset < endOffset) {
      ++nasty.i;

      (element || fragment).append(wrapRichText(nasty.text, {
        ...options,
        voodoo: true
      }));

      nextEntity = entities[nasty.i + 1];
    }

    if(nasty.usedLength <= endOffset) {
      if(nasty.usedLength < endOffset) {
        (element || fragment).append(nasty.text.slice(nasty.usedLength, endOffset));
        nasty.usedLength = endOffset;
      }

      nasty.lastEntity = undefined;
    }

    if(directedAfterContent) {
      setDirection(directedAfterContent);
    }

    if(options.voodoo) {
      return fragment;
    }
  }

  if(nasty.lastEntity) {
    nasty.usedLength = (nasty.lastEntity.offset ?? 0) + (nasty.lastEntity.length ?? 0);
  }

  if(nasty.usedLength < textLength) {
    fragment.append(nasty.text.slice(nasty.usedLength));
  }

  if(options.richButtonCustomEmojiRenderer && !options.wrappingDraft && customEmojis.size) {
    takeRichButtonCustomEmojis(fragment, customEmojis, options);
  }

  // Let button renderers claim their emoji first. Reused elements belong to the text renderer.
  if(options.reuseCustomEmojis && options.customEmojiRenderer && !options.wrappingDraft && customEmojis.size) {
    reuseCustomEmojis(customEmojis, options.reuseCustomEmojis, options.customEmojiRenderer);
  }

  if((!options.wrappingDraft || options.customEmojiRenderer) && customEmojis.size) {
    let renderer = options.customEmojiRenderer;
    if(!renderer) {
      renderer = CustomEmojiRendererElement.create(options);
      fragment.prepend(renderer);
    }

    const loadPromise = renderer.add({
      addCustomEmojis: customEmojis,
      lazyLoadQueue: options.lazyLoadQueue,
      onlyThumb: options.wrappingDraft
    });
    loadPromise && options.loadPromises?.push(loadPromise);
  }

  if(customWraps.size) {
    insertCustomFillers(customWraps);
  }

  fragment.normalize();

  return fragment;
}

function reuseCustomEmojis(
  customEmojis: Map<DocId, CustomEmojiElements>,
  pool: Map<DocId, CustomEmojiElement[]>,
  renderer: CustomEmojiRendererElement
) {
  customEmojis.forEach((elements, docId) => {
    const candidates = pool.get(docId);
    if(!candidates?.length) return;
    Array.from(elements).forEach((element) => {
      const index = candidates.findIndex((candidate) => candidate.renderer === renderer && !candidate.clean);
      if(index === -1) return;
      const [old] = candidates.splice(index, 1);
      old.dataset.stickerEmoji = element.dataset.stickerEmoji;
      old.classList.toggle('custom-emoji-custom-sized', element.classList.contains('custom-emoji-custom-sized'));
      ['--width', '--height'].forEach((property) => {
        const value = element.style.getPropertyValue(property);
        if(value) old.style.setProperty(property, value);
        else old.style.removeProperty(property);
      });
      element.replaceWith(old);
      elements.delete(element);
      elements.add(old);
    });
  });
}

function takeRichButtonCustomEmojis(
  fragment: DocumentFragment,
  customEmojis: Map<DocId, CustomEmojiElements>,
  options: WrapRichTextOptions
) {
  const getRenderer = options.richButtonCustomEmojiRenderer;
  const middleware = options.middleware;
  if(!getRenderer || !middleware) return;

  fragment.querySelectorAll<HTMLElement>(RICH_TEXT_BUTTON_SELECTOR).forEach((button) => {
    const elements = button.querySelectorAll<CustomEmojiElement>('custom-emoji-element');
    if(!elements.length) return;
    const renderer = getRenderer(button, middleware);
    if(!renderer) return;

    const own = new Map<DocId, CustomEmojiElements>();
    elements.forEach((element) => {
      const {docId} = element;
      const set = customEmojis.get(docId);
      set?.delete(element);
      if(set && !set.size) customEmojis.delete(docId);
      let ownSet = own.get(docId);
      if(!ownSet) own.set(docId, ownSet = new Set());
      ownSet.add(element);
    });

    const loadPromise = renderer.add({
      addCustomEmojis: own,
      lazyLoadQueue: options.lazyLoadQueue
    });
    loadPromise && options.loadPromises?.push(loadPromise);
  });
}

export const createCustomFiller = (notFiller?: boolean) => {
  const x = document.createElement('span');
  x.classList.add(notFiller ? 'input-filler2' : 'input-filler');
  x.textContent = BOM;
  return x;
};

export function isCustomFillerNeededBySiblingNode(node: ChildNode | null | undefined) {
  if(
    node?.textContent !== BOM ||
    (node as HTMLElement)?.getAttribute?.('contenteditable') === 'false'
  ) {
    if(!node || node.textContent !== BOM || (node as HTMLElement).firstElementChild) {
      return 2;
    } else if(node.nodeType === node.ELEMENT_NODE) {
      return 1;
    }/*  else if(node.nodeType === node.TEXT_NODE && !node.nodeValue) {
      (node as CharacterData).insertData(0, BOM);
    } */
  }

  return 0;
}

export function insertCustomFillers(elements: Iterable<HTMLElement>) {
  const check = (element: HTMLElement, node: ChildNode | null, method: 'before' | 'after') => {
    const needed = isCustomFillerNeededBySiblingNode(node);
    if(needed === 2) {
      element[method](createCustomFiller());
    } else if(needed === 1 && node) {
      node.appendChild(document.createTextNode(BOM));
    }
  };

  for(const element of elements) {
    const {previousSibling, nextSibling} = element;
    check(element, previousSibling, 'before');
    check(element, nextSibling, 'after');
  }
}

(window as any).wrapRichText = wrapRichText;
