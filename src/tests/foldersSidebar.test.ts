// @vitest-environment ./src/tests/domEnv.ts
import {expect, test} from 'vitest';
import mediaSizes from '@helpers/mediaSizes';
import {setAppSettingsSilent} from '@stores/appSettings';
import useHasFoldersSidebar, {useFoldersSidebarShown} from '@stores/foldersSidebar';

test('the folders move to the side and back with the setting, whichever tab changed it', () => {
  const [hasFoldersSidebar] = useHasFoldersSidebar();
  const [shown] = useFoldersSidebarShown();
  expect(mediaSizes.isLessThanFloatingLeftSidebar).toBe(false);
  expect(hasFoldersSidebar()).toBe(false);

  for(const value of [true, false]) {
    // what a tab does with a change made in another one
    setAppSettingsSilent('tabsInSidebar', value);
    expect(hasFoldersSidebar()).toBe(value);
    expect(shown()).toBe(value);
    expect(document.body.classList.contains('has-folders-sidebar')).toBe(value);
  }
});
