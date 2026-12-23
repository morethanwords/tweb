import {createMemo, JSX} from 'solid-js';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {I18n, i18n, LangPackKey} from '@lib/langPack';
import {CHAT_LIST_SELECTION_HEADER_CLASS} from '@lib/bootSnapshot/pageMarks';

export default function DialogsSelectionHeader(props: {
  count: number,
  countLangKey: LangPackKey,
  onCancel: () => void,
  compact?: boolean,
  actions: JSX.Element
}) {
  const count = createMemo(() => i18n(props.countLangKey, [props.count]));
  const title = <div class="sidebar-header__title">{count()}</div>;

  return (
    <div class={`sidebar-header ${CHAT_LIST_SELECTION_HEADER_CLASS}`}>
      <ButtonIconTsx
        class="close sidebar-close-button"
        icon="close"
        noRipple
        aria-label={I18n.format('Cancel', true)}
        onClick={() => props.onCancel()}
      />
      {props.compact ? <div class="sidebar-header__rows">{title}</div> : title}
      {props.actions}
    </div>
  );
}
