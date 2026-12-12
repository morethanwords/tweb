import type {MarkupTooltipTypes} from '@components/chat/markupTooltip';

export type InputFormattingTypes = 'all' | ReadonlySet<MarkupTooltipTypes>;

const NO_FORMATTING: ReadonlySet<MarkupTooltipTypes> = new Set();

/** The formatting a field declares: its `can-format` types, or every type for a message field (`.input-message-input`) that lists none; any other field declares none. */
export default function getInputFormattingTypes(input: Element): InputFormattingTypes {
  const canFormat = input.getAttribute('can-format');
  if(canFormat === null) {
    return input.classList.contains('input-message-input') ? 'all' : NO_FORMATTING;
  }

  return new Set(canFormat.split(',').map((type) => type.trim()).filter(Boolean) as MarkupTooltipTypes[]);
}
