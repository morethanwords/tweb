import type {ChatBannedRights} from '@layer';

export const bannedRights = (flags: ChatBannedRights['pFlags'], until_date = 0): ChatBannedRights => ({_: 'chatBannedRights', pFlags: flags, until_date});
