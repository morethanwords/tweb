import {copyTextToClipboard} from '@helpers/clipboard';

export default function copyFromElement(element: HTMLElement) {
  copyTextToClipboard(element.textContent);
}
