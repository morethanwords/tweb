import AppBanner from '@components/appBanner';
import type {PendingSuggestionController} from '@components/sidebarLeft/pendingSuggestionController';
import styles from '@components/sidebarLeft/pendingSuggestion.module.scss';
import classNames from '@helpers/string/classNames';
import {isAppBannerShown} from '@stores/appBanner';
import {useIsSidebarCollapsed} from '@stores/foldersSidebar';

export default function createAppSuggestion(): PendingSuggestionController {
  const [isSidebarCollapsed] = useIsSidebarCollapsed();

  return {
    available: () => isAppBannerShown() && !isSidebarCollapsed(),
    component: () => <AppBanner class={classNames(styles.suggestion, styles.secondary)} />
  };
}
