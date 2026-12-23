import {RichText, TextWithEntities, MessageEntity} from '@layer';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import {encodeInlineMath} from '@helpers/math/mathMarker';
import type {LocalTextWithEntities} from '@types';

type Options = {
  webPageId: Long,
  url: string,
  anchorPrefix: string,
  displayTextDiff?: boolean
};

export default function wrapTelegramRichText(
  richText: RichText,
  options?: Options
): TextWithEntities {
  const textWithEntities = wrapTextWithEntities(processRichText(richText, options));

  return textWithEntities;
}

type Output = LocalTextWithEntities & {
  insideSpoiler?: boolean
};

// Every part adds to one output where it stands: a part returning its own, copied into its parent's, was copied again at every level above.
function processRichText(richText: RichText, options: Options): TextWithEntities {
  const output: Output = {text: '', entities: []};
  appendRichText(richText, options, output);
  return {
    _: 'textWithEntities',
    text: output.text,
    entities: output.entities
  };
}

function appendRichText(richText: RichText, options: Options, output: Output): void {
  switch(richText._) {
    case 'textEmpty':
      return;
    case 'textPlain':
      output.text += richText.text;
      return;
    case 'textConcat': {
      for(const part of richText.texts) {
        appendRichText(part, options, output);
      }
      return;
    }
    case 'textBold':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityBold',
        offset,
        length
      }), options, output);
    case 'textItalic':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityItalic',
        offset,
        length
      }), options, output);
    case 'textUnderline':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityUnderline',
        offset,
        length
      }), options, output);
    case 'textStrike':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityStrike',
        offset,
        length
      }), options, output);
    case 'textFixed':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityCode',
        offset,
        length
      }), options, output);
    case 'textUrl': {
      // fetchLong returns a number only for longs in the safe-integer range: a bare truthy check would take a stringified '0' for a real webpage
      const hasWebPage = !!richText.webpage_id && richText.webpage_id !== '0';
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityTextUrl',
        offset,
        length,
        url: hasWebPage ?
          'tg://iv?url=' + encodeURIComponent(richText.url) :
          richText.url,
        safe: hasWebPage
      }), options, output);
    }
    case 'textEmail':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityEmail',
        offset,
        length,
        richTextTarget: richText.email
      } as MessageEntity), options, output);
    case 'textMarked':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityHighlight',
        offset,
        length
      }), options, output);
    case 'textPhone':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityPhone',
        offset,
        length,
        richTextTarget: richText.phone
      } as MessageEntity), options, output);
    case 'textMath':
      output.text += encodeInlineMath(richText.source);
      return;
    case 'textImage':
      return wrapEntity({_: 'textPlain', text: '\x01'}, (offset, length) => ({
        _: 'messageEntityCustomEmoji',
        document_id: richText.document_id,
        offset,
        length,
        w: richText.w,
        h: richText.h
      }), options, output);
    case 'textCustomEmoji':
      return wrapEntity({_: 'textPlain', text: richText.alt || '\x01'}, (offset, length) => ({
        _: 'messageEntityCustomEmoji',
        document_id: richText.document_id,
        offset,
        length
      }), options, output);
    case 'textSpoiler': {
      // a spoiler inside a spoiler hides nothing more, and each nested one costs elements to draw and measure: as many of them held a chat for seconds
      if(output.insideSpoiler) return appendRichText(richText.text, options, output);

      output.insideSpoiler = true;
      wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntitySpoiler',
        offset,
        length
      }), options, output);
      output.insideSpoiler = false;
      return;
    }
    case 'textMention':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityMention',
        offset,
        length
      }), options, output);
    case 'textHashtag':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityHashtag',
        offset,
        length
      }), options, output);
    case 'textBotCommand':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityBotCommand',
        offset,
        length
      }), options, output);
    case 'textCashtag':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityCashtag',
        offset,
        length
      }), options, output);
    case 'textAutoUrl':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityUrl',
        offset,
        length
      }), options, output);
    case 'textAutoEmail':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityEmail',
        offset,
        length
      }), options, output);
    case 'textAutoPhone':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityPhone',
        offset,
        length
      }), options, output);
    case 'textBankCard':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityBankCard',
        offset,
        length
      }), options, output);
    case 'textTonAddress':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityTonAddress',
        offset,
        length
      }), options, output);
    case 'textMentionName':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityMentionName',
        offset,
        length,
        user_id: richText.user_id
      }), options, output);
    case 'textDate':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityFormattedDate',
        pFlags: richText.pFlags,
        offset,
        length,
        date: richText.date
      }), options, output);
    case 'textSubscript':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntitySubscript',
        offset,
        length
      } as any), options, output);
    case 'textSuperscript':
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntitySuperscript',
        offset,
        length
      } as any), options, output);
    case 'textAnchor': {
      // an anchor is an element's id only on a page (made its own by the prefix): elsewhere a bare id would shadow the app's own ids, so only its text is kept
      if(!options?.anchorPrefix) {
        return appendRichText(richText.text, options, output);
      }

      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityAnchor',
        offset,
        length,
        name: options.anchorPrefix + richText.name,
        richTextReference: length > 0
      } as MessageEntity), options, output);
    }
    case 'textDiff': {
      if(!options?.displayTextDiff) return appendRichText(richText.text, options, output);

      wrapEntity(richText.old_text, (offset, length) => ({
        _: 'messageEntityDiffDelete',
        offset,
        length
      }), options, output);
      return wrapEntity(richText.text, (offset, length) => ({
        _: 'messageEntityDiffInsert',
        offset,
        length
      }), options, output);
    }
    case 'textButton': {
      const index = output.entities.length;
      const offset = output.text.length;
      appendRichText(richText.text, options, output);
      const length = output.text.length - offset;
      if(!length) return;
      const entities: MessageEntity[] = [{_: 'messageEntityRichButton', offset, length, button: richText}];
      if(richText.type._ === 'inlineButtonTypeUrl') {
        entities.push({_: 'messageEntityTextUrl', offset, length, url: richText.type.url});
      }
      // before the label's own, as an entity is before those inside it
      output.entities.splice(index, 0, ...entities);
      return;
    }
    default:
      return;
  }
}

function wrapEntity(
  innerRichText: RichText,
  createEntity: (offset: number, length: number) => MessageEntity,
  options: Options,
  output: Output
): void {
  const offset = output.text.length;
  const index = output.entities.push(undefined) - 1;
  appendRichText(innerRichText, options, output);
  output.entities[index] = createEntity(offset, output.text.length - offset);
}
