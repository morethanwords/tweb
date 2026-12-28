import type AppMediaViewer from '@components/mediaViewer';
import type {MediaSearchContext} from '@components/appMediaPlaybackController';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {NULL_PEER_ID} from '@appManagers/constants';

/** The local viewer pages only through `targets`, even when a chat is supplied for context. */
export default function openMediaViewerAt(options: {
  targets: AppMediaViewer['target'][],
  at: number,
  target: HTMLElement,
  searchContext?: Omit<MediaSearchContext, 'useSearch'>,
  fromNews?: boolean,
  onOpenChat?: AppMediaViewer['onOpenChat'],
  Viewer?: typeof AppMediaViewer
}) {
  const {targets, at} = options;
  const current = targets[at];
  const message = current?.message;
  if(!current || !message) {
    return;
  }

  const isDefined = (target: AppMediaViewer['target']): target is NonNullable<AppMediaViewer['target']> => !!target;
  const viewer = new (options.Viewer ?? hotReloadGuard.AppMediaViewer)(true);
  viewer.fromNews = !!options.fromNews;
  viewer.onOpenChat = options.onOpenChat;
  viewer
  .setSearchContext({
    ...(options.searchContext ?? {peerId: NULL_PEER_ID, inputFilter: {_: 'inputMessagesFilterEmpty'}}),
    useSearch: false
  })
  .openMedia({
    message,
    index: current.index,
    target: options.target,
    fromRight: 0,
    reverse: false,
    prevTargets: targets.slice(0, at).filter(isDefined),
    nextTargets: targets.slice(at + 1).filter(isDefined)
  });
}
