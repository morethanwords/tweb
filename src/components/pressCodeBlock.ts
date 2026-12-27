import {toastNew} from '@components/toast';
import {CodeBlockClickTarget, toggleCodeBlockWrap} from '@helpers/dom/codeBlockClick';
import copyFromElement from '@helpers/dom/copyFromElement';

export function copyCode(code: HTMLElement) {
  copyFromElement(code);
  toastNew({langPackKey: 'CodeCopied'});
}

export default function pressCodeBlock(target: CodeBlockClickTarget) {
  if(target.isWrapToggle) {
    toggleCodeBlockWrap(target);
  } else {
    copyCode(target.code);
  }
}
