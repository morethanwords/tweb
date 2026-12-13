import type AppMediaViewer from '@components/mediaViewer';
import type {MediaSearchContext} from '@components/appMediaPlaybackController';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {NULL_PEER_ID} from '@appManagers/constants';

/**
 * The media viewer opened at one of a list of media already at hand (`targets[at]`), paging through the rest of the
 * list in its order and nothing else: the search the viewer would page by is not asked (`useSearch: false`).
 */
export default function openMediaViewerAt(options: {
  targets: AppMediaViewer['target'][],
  at: number,
  /** what the viewer opens from */
  target: HTMLElement,
  /** what the list is of: of no chat unless said, so that what a chat gets meanwhile does not join it */
  searchContext?: Omit<MediaSearchContext, 'useSearch'>,
  /** opened from News: the chat its author opens is too */
  fromNews?: boolean,
  /** the viewer's class as the caller has it (a component's, from its context): the app's own otherwise */
  Viewer?: typeof AppMediaViewer
}) {
  const {targets, at} = options;
  const viewer = new (options.Viewer ?? hotReloadGuard.AppMediaViewer)(true);
  viewer.fromNews = options.fromNews;
  viewer
  .setSearchContext({
    ...(options.searchContext ?? {peerId: NULL_PEER_ID, inputFilter: {_: 'inputMessagesFilterEmpty'}}),
    useSearch: false
  })
  .openMedia({
    message: targets[at].message,
    index: targets[at].index,
    target: options.target,
    fromRight: 0,
    reverse: false,
    prevTargets: targets.slice(0, at),
    nextTargets: targets.slice(at + 1)
  });
}
