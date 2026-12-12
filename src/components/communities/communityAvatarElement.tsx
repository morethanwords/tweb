import {render} from 'solid-js/web';
import CommunityAvatar from '@components/communities/communityAvatar';
import {useCommunity} from '@stores/communities';

export default function createCommunityAvatarElement(
  communityId: ChatId,
  size: number
) {
  const mount = document.createElement('div');
  const dispose = render(() => {
    const community = useCommunity(() => communityId);
    return (
      <CommunityAvatar
        community={community()}
        title={community()?.title}
        size={size}
      />
    );
  }, mount);

  return {
    dispose,
    element: mount.firstElementChild as HTMLElement
  };
}
