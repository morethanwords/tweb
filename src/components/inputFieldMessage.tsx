import type {AnimationItemGroup} from '@components/animationIntersector';
import Button from '@components/buttonTsx';
import type {MarkupTooltipTypes} from '@components/chat/markupTooltip';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import createEmojiDropdownButton from '@components/emojiDropdownButton';
import {EmoticonsDropdown} from '@components/emoticonsDropdown';
import {IconTsx} from '@components/iconTsx';
import InputFieldAnimated from '@components/inputFieldAnimated';
import {getTransition} from '@config/transitions';
import cloneDOMRect from '@helpers/dom/cloneDOMRect';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import {getSendEnterKeyHint} from '@helpers/dom/isSendShortcutPressed';
import ListenerSetter from '@helpers/listenerSetter';
import liteMode from '@helpers/liteMode';
import {getOverlayRoot} from '@helpers/appWindow';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import throttle from '@helpers/schedulers/throttle';
import Animated from '@helpers/solid/animations';
import classNames from '@helpers/string/classNames';
import {_i18n, LangPackKey} from '@lib/langPack';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {Accessor, createEffect, createSignal, onCleanup, Show, untrack} from 'solid-js';
import {Portal} from 'solid-js/web';
import type {AiEditorContext} from '@components/richMessageInput/aiContext';
import {AiEditorButton} from '@components/richMessageInput/aiButton';

type InputFieldMessageProps = {
  placeholder?: LangPackKey,
  name?: string,
  withLinebreaks?: boolean,
  maxLength?: number,
  canHaveFormatting?: MarkupTooltipTypes[],
  animationGroup?: AnimationItemGroup,
  listenerSetter?: ListenerSetter,
  onScroll?: () => void,
  onInput?: (hasValue: boolean, length: number) => void,
  draft?: Parameters<InputFieldAnimated['setValueSilently']>[0],
  ref?: (inputField: InputFieldAnimated) => void,
  btnConfirm?: HTMLElement,
  btnProps?: Parameters<typeof Button>[0],
  stars?: Accessor<number>,
  ai?: AiEditorContext,
  /** The popup sends on the send shortcut (`confirmShortcutIsSendShortcut`), so it breaks no line here. */
  sendOnShortcut?: boolean,
  /** Where the emoji dropdown opens: what is in full screen shows only what is inside it. */
  overlayRoot?: () => HTMLElement
};

const InputFieldMessage = (props: InputFieldMessageProps) => {
  const [container, setContainer] = createSignal<HTMLDivElement>();
  const [inputFieldContainer, setInputFieldContainer] = createSignal<HTMLDivElement>();

  const inputField = new InputFieldAnimated({
    placeholder: props.placeholder ?? 'PreviewSender.CaptionPlaceholder',
    name: props.name ?? 'message',
    withLinebreaks: props.withLinebreaks ?? true,
    maxLength: props.maxLength,
    canHaveFormatting: props.canHaveFormatting
  });

  const additionalClass = 'simple-message-input';
  let btnConfirm = untrack(() => props.btnConfirm);

  {
    const _additionalClass = additionalClass + '-confirm';
    const contentClass = _additionalClass + '-content';
    let contentWrapper!: HTMLDivElement;
    const inner = () => (
      <Animated
        type="cross-fade"
        itemClass={contentClass + '-item'}
        noItemClass
      >
        <Show
          when={props.stars?.() ?? 0}
          fallback={<IconTsx icon="logo" class={_additionalClass + '-icon icon-mirror'} />}
        >
          <span class={_additionalClass + '-inner'}>
            <IconTsx icon="star" class={_additionalClass + '-inner-star'} />
            {numberThousandSplitterForStars(props.stars?.() ?? 0) + ''}
          </span>
        </Show>
      </Animated>
    );

    if(btnConfirm) {
      btnConfirm.classList.add(_additionalClass);
      if(!btnConfirm.hasAttribute('aria-label')) _i18n(btnConfirm, 'Send', undefined, 'aria-label');

      <Portal
        mount={btnConfirm}
        ref={(el) => {
          contentWrapper = el;
          el.classList.add(contentClass);
        }}
      >
        {inner()}
      </Portal>;
    } else {
      <Button
        {...(props.btnProps || {})}
        ariaLabel="Send"
        ref={(ref) => {
          btnConfirm = ref;
          if(typeof(props.btnProps?.ref) === 'function') {
            props.btnProps.ref(ref);
          }
        }}
        primaryFilled
        class={classNames(_additionalClass, props.btnProps?.class)}
        noRipple
      >
        <div ref={contentWrapper} class={contentClass}>
          {inner()}
        </div>
      </Button>;
    }

    let prevWidth: number | undefined;
    createEffect(() => {
      props.stars?.();
      queueMicrotask(() => {
        const last = contentWrapper?.lastElementChild as HTMLElement | null;
        const btn = btnConfirm;
        if(!last?.offsetWidth || !btn) return;
        const style = getComputedStyle(btn);
        const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const minWidth = parseFloat(style.minWidth) || 0;
        const currentWidth = Math.max(last.offsetWidth + padding, minWidth);
        if(prevWidth !== undefined && prevWidth !== currentWidth && liteMode.isAvailable('animations')) {
          btn.animate([
            {width: prevWidth + 'px'},
            {width: currentWidth + 'px'}
          ], {
            duration: 200,
            easing: getTransition('standard').easing
          });
        }
        prevWidth = currentWidth;
      });
    });
  }

  if(props.animationGroup) {
    inputField.input.dataset.animationGroup = props.animationGroup;
  }

  inputField.input.classList.replace('input-field-input', 'input-message-input');
  inputField.input.classList.add(additionalClass + '-input');

  inputField.placeholder.classList.add(
    'input-message-placeholder',
    additionalClass + '-placeholder'
  );
  inputField.label?.classList.add(additionalClass + '-limit');

  const editor = attachPlainMessageEditor(inputField.input, {leaveSendShortcut: props.sendOnShortcut});
  if(props.sendOnShortcut) createEffect(() => {
    inputField.input.enterKeyHint = getSendEnterKeyHint();
  });

  if(props.listenerSetter) {
    if(props.onScroll) {
      props.listenerSetter.add(inputField.input)('scroll', props.onScroll);
    }

    if(props.onInput) {
      props.listenerSetter.add(inputField.input)('input', throttle(() => {
        const {value} = getRichValueWithCaret(inputField.input);
        const trimmed = value.trim();
        props.onInput?.(!!trimmed, trimmed ? value.length : 0);
      }, 120, true));
    }
  }

  if(props.draft !== undefined) {
    inputField.setValueSilently(props.draft);
  }

  let emoticonsDropdown: EmoticonsDropdown;
  const {button: emojiButton, dispose} = createEmojiDropdownButton({
    inputField,
    class: additionalClass + '-emoji',
    animationGroup: props.animationGroup,
    customParentElement: () => (props.overlayRoot ?? getOverlayRoot)(),
    onEmoticonsDropdown: (dropdown) => {
      emoticonsDropdown = dropdown;
      emoticonsDropdown.getElement().style.transformOrigin = 'var(--transform-origin-inline-start) 100%';
    },
    getOpenPosition: () => {
      const containerEl = container();
      if(!containerEl) return {top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0};
      const rect = containerEl.getBoundingClientRect();
      const cloned = cloneDOMRect(rect);
      cloned.left = rect.left;
      cloned.top = rect.top - 420 - 8;
      return cloned;
    }
  });

  onCleanup(() => {
    dispose();
    editor.destroy();
    inputField.destroy();
  });

  props.ref?.(inputField);

  const aiReady = () => {
    const ai = props.ai;
    const containerEl = inputFieldContainer();
    const appendToEl = container();
    return ai && containerEl && appendToEl ? {ai, container: containerEl, appendTo: appendToEl} : undefined;
  };

  return (
    <div
      ref={setContainer}
      class={additionalClass + '-container'}
    >
      {emojiButton}
      <div ref={setInputFieldContainer} class={classNames('input-message-container', additionalClass + '-inputs')}>
        {inputField.heightWrapper}
        {inputField.placeholder}
      </div>
      {inputField.label}
      {btnConfirm}
      <Show when={aiReady()}>
        {(ready) => (
          <SolidJSHotReloadGuardProvider>
            <AiEditorButton
              class='simple-message-input-ai-button'
              context={ready().ai}
              container={ready().container}
              appendTo={ready().appendTo}
              canSend={false}
              inputField={inputField}
              onApply={(text) => inputField.setValueSilently(text)}
            />
          </SolidJSHotReloadGuardProvider>
        )}
      </Show>
    </div>
  );
};

export default InputFieldMessage;
