import {createEffect, createSignal, createUniqueId, For, onCleanup, onMount, Show} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {i18n, LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import RadioFieldTsx from '@components/radioFieldTsx';
import Row from '@components/rowTsx';

import '@components/rtmp/outputDevicePopup.scss';
import Section from '@components/section';

export type OutputDevicePopupOptions = {
  kind: MediaDeviceKind,
  currentId?: string,
  titleLangKey?: LangPackKey,
  onPick: (deviceId: string) => void,
  onStaleCurrentId?: () => void
};

export default function showOutputDevicePopup(options: OutputDevicePopupOptions): void {
  createPopup(() => {
    const radioName = createUniqueId();
    const [chosenDeviceId, setChosenDeviceId] = createSignal(options.currentId || '');
    // Guard against firing `onStaleCurrentId` more than once per popup
    // lifecycle (it's an idempotent prune, but repeated calls would still
    // shadow follow-up user picks made before the popup closes).
    let prunedStaleId = false;

    const [devices, setDevices] = createSignal<MediaDeviceInfo[] | undefined>(undefined);

    const refresh = () => {
      navigator.mediaDevices.enumerateDevices().then((list) => {
        const filtered = list.filter((d) => d.kind === options.kind);
        setDevices(filtered);

        if(
          !prunedStaleId &&
          chosenDeviceId() &&
          !filtered.some((d) => d.deviceId === chosenDeviceId())
        ) {
          prunedStaleId = true;
          setChosenDeviceId('');
          options.onStaleCurrentId?.();
        }
      }).catch(() => setDevices([]));
    };

    onMount(() => {
      refresh();
      navigator.mediaDevices.addEventListener?.('devicechange', refresh);
      onCleanup(() => navigator.mediaDevices.removeEventListener?.('devicechange', refresh));
    });

    const renderForm = () => {
      const list = devices();
      if(!list) return;

      // Drop placeholder entries Chrome returns before media permission is
      // granted — they share an empty/`'default'` deviceId with our own
      // "Default" sentinel below and would otherwise render as a duplicate.
      const filtered = list.filter((d) => d.deviceId && d.deviceId !== 'default');

      const values = [
        {
          label: i18n('Rtmp.OutputPopup.Default'),
          value: ''
        },
        ...filtered.map((device) => ({
          label: wrapEmojiText(device.label || device.deviceId),
          value: device.deviceId
        }))
      ];

      return (
        <form>
          <For each={values}>{({label, value}) => (
            <Row>
              <Row.RadioField>
                <RadioFieldTsx
                  class="disable-hover"
                  checked={chosenDeviceId() === value}
                  name={radioName}
                  value={value}
                  onChange={(checked) => checked && setChosenDeviceId(value)}
                />
              </Row.RadioField>
              <Row.Title>{label}</Row.Title>
            </Row>
          )}</For>
        </form>
      );
    };

    const [show, setShow] = createSignal(false);
    createEffect(() => {
      if(devices()) {
        setShow(true);
      }
    });

    return (
      <PopupElement class="rtmp-output-popup" closable show={show()}>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>{i18n(options.titleLangKey || 'Rtmp.OutputPopup.Title')}</PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Body>
          <PopupElement.Scrollable>
            <Section noMarginBottom>
              {renderForm()}
            </Section>
            <PopupElement.FooterPlaceholder />
          </PopupElement.Scrollable>
        </PopupElement.Body>
        <PopupElement.Footer floating>
          <PopupElement.FooterButton
            color="primary"
            langKey="Save"
            callback={() => {
              options.onPick(chosenDeviceId());
            }}
          />
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
