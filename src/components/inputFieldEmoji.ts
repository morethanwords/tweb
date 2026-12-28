import {EMOTICONS_DROPDOWN_HEIGHT} from '@components/emoticonsDropdown/constants';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import deepEqual from '@helpers/object/deepEqual';
import {TextWithEntities} from '@layer';
import InputField, {InputFieldOptions} from '@components/inputField';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import classNames from '@helpers/string/classNames';
import styles from '@components/inputFieldEmoji.module.scss';
import cloneDOMRect from '@helpers/dom/cloneDOMRect';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';

export class InputFieldEmoji extends InputField {
  private richOriginalValue: TextWithEntities;
  private dispose: () => void;
  private editor: ChatInputEditor;

  constructor(options?: InputFieldOptions) {
    super({
      canWrapCustomEmojis: true,
      ...options
    })

    this.editor = attachPlainMessageEditor(this.input);

    const {button, dispose} = hotReloadGuard.createEmojiDropdownButton({
      inputField: this,
      animationGroup: undefined,
      class: classNames(
        styles.EmojiButton,
        this.options.withLinebreaks && styles.multiline
      ),
      customParentElement: getOverlayRoot,
      getOpenPosition: () => {
        if(this.options.withLinebreaks) {
          const rect = this.input.getBoundingClientRect();
          const cloned = cloneDOMRect(rect);
          cloned.top += rect.height;
          if(cloned.top + EMOTICONS_DROPDOWN_HEIGHT > getAppWindow().innerHeight) {
            cloned.top = rect.top - EMOTICONS_DROPDOWN_HEIGHT - 8;
          }

          cloned.left += rect.width / 2;
          return cloned;
        }

        const rect = button.getBoundingClientRect();
        const cloned = cloneDOMRect(rect);
        cloned.left = rect.left + rect.width / 2;
        cloned.top = rect.top + rect.height / 2;
        return cloned;
      }
    });
    this.dispose = dispose;
    this.container.classList.add(styles.Field);
    this.input.after(button);
  }

  public cleanup() {
    this.editor.destroy();
    this.dispose();
  }

  get richValue(): TextWithEntities {
    const {value, entities} = getRichValueWithCaret(this.input);
    return {_: 'textWithEntities', text: value, entities};
  }
  set richValue(value: TextWithEntities) {
    this.value = value;
  }

  public setRichOriginalValue(value: TextWithEntities) {
    this.richOriginalValue = value;
    this.value = value;
  }

  isChanged() {
    return !deepEqual(this.richValue, this.richOriginalValue);
  }
}
