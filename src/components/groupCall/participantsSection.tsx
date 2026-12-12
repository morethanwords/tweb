import {Accessor, Show} from 'solid-js';
import Section from '@components/section';
import Row from '@components/rowTsx';
import {i18n, LangPackKey} from '@lib/langPack';
import {Middleware} from '@helpers/middleware';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';

export type GroupCallParticipantsActions = {
  addPeople: () => void,
  addPeopleLabel: LangPackKey,
  shareLink?: () => void
};

export default function createGroupCallParticipantsSection(options: {
  list: HTMLElement,
  actions?: Accessor<GroupCallParticipantsActions | undefined>,
  middleware: Middleware
}) {
  return wrapSolidComponent(() => (
    <Section class="group-call-participants-section" noShadow>
      {options.list}
      <Show when={options.actions?.()}>
        {(actions) => (
          <>
            <Row clickable={() => actions().addPeople()}>
              <Row.Icon icon="adduser" noBackground />
              <Row.Title>{i18n(actions().addPeopleLabel)}</Row.Title>
            </Row>
            <Show when={actions().shareLink}>
              <Row clickable={() => actions().shareLink()}>
                <Row.Icon icon="link" noBackground />
                <Row.Title>{i18n('ShareLink')}</Row.Title>
              </Row>
            </Show>
          </>
        )}
      </Show>
    </Section>
  ), options.middleware);
}
