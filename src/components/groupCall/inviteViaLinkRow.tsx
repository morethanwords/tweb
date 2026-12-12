import Row from '@components/rowTsx';
import {Middleware} from '@helpers/middleware';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {i18n} from '@lib/langPack';

export default function createInviteViaLinkRow(options: {
  middleware: Middleware,
  onClick: () => void
}) {
  return wrapSolidComponent(() => (
    <Row
      clickable={options.onClick}
      role="button"
      tabIndex={0}
    >
      <Row.Icon icon="link_filled" />
      <Row.Title>{i18n('ConferenceCall.Invite.ViaLink')}</Row.Title>
    </Row>
  ), options.middleware);
}
