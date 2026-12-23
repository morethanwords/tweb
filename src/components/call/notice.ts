import SetTransition from '@components/singleTransition';
import styles from '@components/call/callQuality.module.scss';

export type CallNotice = ReturnType<typeof createCallNotice>;

/** The pill only scales in and out and stays in the DOM, so it is hidden from assistive technology; its text goes to a polite status region, only while shown */
export default function createCallNotice(options: {
  /** Called again for every announcement: the text may hold a peer name that loads on its own. */
  text: () => HTMLElement,
  icon?: Element
}) {
  const element = document.createElement('div');
  element.classList.add('call-party-state', styles.notice);
  element.setAttribute('aria-hidden', 'true');

  const text = options.text();
  text.classList.add('call-party-state-text');
  if(options.icon) {
    element.append(options.icon);
  }
  element.append(text);

  const announcement = document.createElement('span');
  announcement.classList.add('sr-only');
  announcement.setAttribute('role', 'status');

  let visible = false;
  const setVisible = (value: boolean) => {
    if(visible === value) {
      return;
    }

    visible = value;
    SetTransition({
      element,
      className: 'is-visible',
      forwards: value,
      duration: 300
    });
    announcement.replaceChildren(...(value ? [options.text()] : []));
  };

  return {
    element,
    announcement,
    setVisible,
    get visible() {
      return visible;
    }
  };
}
