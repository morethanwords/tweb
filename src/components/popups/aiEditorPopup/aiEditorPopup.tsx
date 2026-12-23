import {I18nTsx} from '@helpers/solid/i18n';
import {AiComposeTone, InputRichMessage, RichMessage, TextWithEntities} from '@layer';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {LocalTextWithEntities} from '@types';
import PopupElement, {createPopup} from '../indexTsx';
import styles from './aiEditorPopup.module.scss';
import {AiEditorPopupBodyContent} from './bodyContent';
import AiEditorPopupProvider from '@components/popups/aiEditorPopup/provider';
import type {AiSendStyle} from '@components/chat/aiSendStyles';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import type {AppManagers} from '@lib/managers';


export type AiEditorSendOptions = {
  silent?: boolean;
  scheduleDate?: number;
  scheduleRepeatPeriod?: number;
  effect?: DocId;
};

export type AiEditorActionResult = MaybePromise<boolean | void>;

export type AiEditorPopupProps = {
  peerId: PeerId;
  managers?: AppManagers;
  text: TextWithEntities.textWithEntities;
  richMessage?: InputRichMessage.inputRichMessage;
  initialTones?: AiComposeTone[];
  onApply: (text: LocalTextWithEntities, request?: ComposeMessageWithAiArgs) => AiEditorActionResult;
  onApplyRichMessage?: (richMessage: RichMessage, request?: ComposeMessageWithAiArgs) => AiEditorActionResult;
  onSend?: (text: LocalTextWithEntities, options?: AiEditorSendOptions) => AiEditorActionResult;
  onSendRichMessage?: (richMessage: RichMessage, options?: AiEditorSendOptions) => AiEditorActionResult;
  canSendWhenOnline?: () => boolean | Promise<boolean>;
  isScheduled?: boolean;
  savedSendStyle?: AiSendStyle;
  onSaveSendStyle?: (style: AiSendStyle | undefined) => boolean;
  onClose?: () => void;
};

const AiEditorPopup = (props: AiEditorPopupProps) => {
  return (
    <PopupElement
      class={styles.popup}
      containerClass={styles.container}
      managers={props.managers}
      onClose={props.onClose}
    >
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title>
          <I18nTsx key='AiEditor.Title' />
        </PopupElement.Title>
      </PopupElement.Header>
      <PopupElement.Body>
        <AiEditorPopupProvider {...props}>
          <AiEditorPopupBodyContent />
        </AiEditorPopupProvider>
      </PopupElement.Body>
    </PopupElement>
  );
};

export function openAiEditorPopup(props: AiEditorPopupProps, HotReloadGuard: typeof SolidJSHotReloadGuardProvider) {
  createPopup(() => <HotReloadGuard><AiEditorPopup {...props} /></HotReloadGuard>);
}
