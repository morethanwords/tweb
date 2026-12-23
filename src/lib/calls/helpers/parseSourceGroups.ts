import {GroupCallParticipantVideoSourceGroup} from '@layer';
import {toTelegramSource} from '@lib/calls/utils';

export function parseSourceGroups(sdpLines: string[]) {
  const telegramSourceGroups = sdpLines.map((str) => {
    const [semantics, ...rest] = str.split(' ');

    const sourceGroup: GroupCallParticipantVideoSourceGroup = {
      _: 'groupCallParticipantVideoSourceGroup',
      semantics,
      sources: rest.map((ssrc) => toTelegramSource(+ssrc))
    };

    return sourceGroup;
  });

  return telegramSourceGroups.length ? telegramSourceGroups : undefined;
}
