import {onCleanup, onMount} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import InfoSheet from '@components/popups/infoSheet';
import MediaHeader from '@components/mediaHeader';
import FeatureRows from '@components/featureRows';
import {IconTsx} from '@components/iconTsx';
import createAiEditorIcon from '@components/chat/createAiEditorIcon';
import {revealFieldText} from '@components/chat/textReveal';
import {nodeWindowTimeout} from '@helpers/appWindow';
import liteMode from '@helpers/liteMode';
import removeWithAnimations from '@helpers/dom/removeWithAnimations';
import {i18n} from '@lib/langPack';
import styles from '@components/popups/speechPrivacy.module.scss';

const START_DELAY = 400;
const WORD_STAGGER = 140;

function SpeechSample() {
  let box: HTMLDivElement, text: HTMLDivElement;
  const cancels: Array<() => void> = [];
  const later = (callback: () => void, delay: number) => cancels.push(nodeWindowTimeout(() => text, callback, delay));
  onCleanup(() => cancels.forEach((cancel) => cancel()));

  const level = liteMode.getAnimationLevel();
  onMount(() => {
    if(level < 2) return;
    text.classList.add(styles.hidden);
    later(() => {
      if(!text.isConnected) return;
      const {layer, duration} = revealFieldText(text, box, {level, stagger: WORD_STAGGER, maxWords: Infinity});
      later(() => {
        text.classList.remove(styles.hidden);
        removeWithAnimations(layer);
      }, duration);
    }, START_DELAY);
  });

  return (
    <div class={styles.demo}>
      <span class={styles.mic} aria-hidden="true">
        <IconTsx icon="microphone_filled" />
      </span>
      <div ref={box} class={styles.text}>
        <div ref={text} dir="auto">{i18n('SpeechToText.Privacy.Demo')}</div>
      </div>
    </div>
  );
}

export default function showSpeechPrivacySheet() {
  createPopup(() => (
    <InfoSheet noCloseButton footer={<PopupElement.FooterButton langKey="SpeechToText.Privacy.Understood" />}>
      <SpeechSample />
      <MediaHeader>
        <MediaHeader.Title>{i18n('SpeechToText.Privacy.Title')}</MediaHeader.Title>
        <MediaHeader.Subtitle color="secondary">{i18n('SpeechToText.Privacy.Subtitle')}</MediaHeader.Subtitle>
      </MediaHeader>
      <FeatureRows
        rows={[{
          icon: 'lock',
          title: i18n('SpeechToText.Privacy.Fully'),
          subtitle: i18n('SpeechToText.Privacy.FullyText')
        }, {
          icon: 'ai_letters_plain',
          iconElement: createAiEditorIcon,
          title: i18n('SpeechToText.Privacy.Models'),
          subtitle: i18n('SpeechToText.Privacy.ModelsText')
        }, {
          icon: 'download',
          title: i18n('SpeechToText.Privacy.Compact'),
          subtitle: i18n('SpeechToText.Privacy.CompactText')
        }]}
      />
    </InfoSheet>
  ));
}
