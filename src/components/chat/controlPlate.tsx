import {JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';

export const CHAT_INPUT_PLATE_CLASS = 'chat-input-plate';

export const CHAT_INPUT_PLATE_SINGLE_CLASS = 'is-single';

export default function ChatInputPlate(props: {
  class?: string,
  left?: JSX.Element,
  center: JSX.Element,
  right?: JSX.Element
}): JSX.Element {
  return (
    <div class={classNames(CHAT_INPUT_PLATE_CLASS, 'rows-wrapper-row', props.class)}>
      <div class={`${CHAT_INPUT_PLATE_CLASS}-side`}>{props.left}</div>
      <div class={`${CHAT_INPUT_PLATE_CLASS}-center`}>{props.center}</div>
      <div class={`${CHAT_INPUT_PLATE_CLASS}-side`}>{props.right}</div>
    </div>
  );
}
