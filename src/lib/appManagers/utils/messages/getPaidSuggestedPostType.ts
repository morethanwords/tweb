import type {Message} from '@layer';

/** A post published for money: only the channel's admins get the flags */
export default function getPaidSuggestedPostType(message: Message | undefined): 'stars' | 'ton' | undefined {
  const pFlags = (message as Message.message)?.pFlags;
  if(pFlags?.paid_suggested_post_ton) return 'ton';
  if(pFlags?.paid_suggested_post_stars) return 'stars';
}
