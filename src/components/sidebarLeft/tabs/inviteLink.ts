import {copyTextToClipboard} from '@helpers/clipboard';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {setDirection} from '@helpers/dom/setInnerHTML';
import ListenerSetter from '@helpers/listenerSetter';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {MiddleEllipsisElement} from '@components/middleEllipsis';
import shareUrlToPeers from '@components/popups/shareUrl';
import ripple from '@components/ripple';
import {toastNew} from '@components/toast';
import wrapLinkAddress from '@components/linkAddress';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';

export class InviteLink {
  public container: HTMLDivElement;
  public textElement: HTMLDivElement;
  public button: HTMLButtonElement;
  public buttonText: HTMLSpanElement;
  public onButtonClick?: () => void;

  public url: string;
  private whole?: boolean;

  constructor({
    buttons,
    button,
    onButtonClick,
    listenerSetter,
    url,
    noRightButton,
    onClick,
    whole,
    class: className
  }: {
    buttons?: Parameters<typeof ButtonMenuToggle>[0]['buttons'],
    button?: HTMLButtonElement | HTMLButtonElement[] | false,
    onButtonClick?: () => void,
    listenerSetter: ListenerSetter,
    url?: string,
    noRightButton?: boolean,
    onClick?: () => void,
    /** A link someone else chose: written out whole on as many lines as it takes; the short form cuts the middle, where the host of a long one ends. */
    whole?: boolean,
    class?: string
  }) {
    this.onButtonClick = onButtonClick;
    this.whole = whole;

    const linkContainer = this.container = document.createElement('div');
    linkContainer.classList.add('invite-link-container');
    if(className) linkContainer.classList.add(...className.split(' ').filter(Boolean));

    const link = document.createElement('div');
    link.classList.add('invite-link', 'rp-overflow');
    if(whole) link.classList.add('is-whole');

    const text = this.textElement = document.createElement('div');
    text.classList.add('invite-link-text');

    let rightButton: HTMLElement | undefined;
    if(buttons) {
      rightButton = ButtonMenuToggle({
        buttons,
        direction: 'bottom-left',
        buttonOptions: {noRipple: true, ariaLabel: 'MultiAccount.More'},
        listenerSetter
      });
    } else if(!noRightButton) {
      rightButton = ButtonIcon('copy', {noRipple: true, ariaLabel: 'CopyLink'});
      attachClickEvent(rightButton, () => this.copyLink(), {listenerSetter});
    }

    if(rightButton) rightButton.classList.add('invite-link-menu');

    if(!button && button !== false) {
      button = Button('', {text: 'ShareLink'});
      this.buttonText = button.lastElementChild as HTMLSpanElement;
      attachClickEvent(button, () => {
        if(this.onButtonClick) this.onButtonClick();
        else this.shareLink();
      }, {listenerSetter});
    }

    const buttonElements = button ? (Array.isArray(button) ? button : [button]) : [];
    buttonElements.forEach((element) => {
      element.className = 'btn-primary btn-color-primary invite-link-button';
    });
    this.button = buttonElements[0];

    let buttonsElement: HTMLElement;
    if(buttonElements.length > 1) {
      buttonsElement = document.createElement('div');
      buttonsElement.classList.add('invite-link-buttons');
      buttonsElement.append(...buttonElements);
    } else {
      buttonsElement = buttonElements[0];
    }

    if(url) this.setUrl(url);
    ripple(link);
    link.append(...(rightButton ? [text, rightButton] : [text]));

    linkContainer.append(link, buttonsElement || '');

    attachClickEvent(link, onClick || (() => this.copyLink()), {listenerSetter});
  }

  public setUrl(url: string) {
    this.url = url;
    if(this.whole) {
      this.textElement.replaceChildren(wrapLinkAddress(normalizeUrlProtocol(url)));
      return;
    }

    let s = url;
    if(s.includes('//')) {
      s = url.split('//').slice(1).join('//');
    }

    const element = MiddleEllipsisElement.create();
    setDirection(element);
    element.textContent = wrapPlainText(s);

    this.textElement.replaceChildren(element);
  }

  public copyLink = (url: string = this.url) => {
    if(!url) return;
    copyTextToClipboard(url);
    toastNew({langPackKey: 'LinkCopied'});
  };

  public shareLink = (url: string = this.url) => {
    if(!url) return;
    shareUrlToPeers({url, openAfter: true});
  };
}
