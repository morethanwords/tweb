import {closeStory, openStory, takeStoryPart} from '../popupSandbox.helpers';
import {test} from '../workerContext';
import {finishRun} from './output';
import {walkSandbox} from './sandbox';

const SHOWN_TIMEOUT = 20_000;
const CLOSE_TIMEOUT = 30_000;
const STORY_DEADLINE = 120_000;
const PARTS = Number(process.env.LANGSHOTS_PARTS) || 16;
// LANGSHOTS_STORIES=a,b narrows the walk to those ids; LANGSHOTS_LIMIT=N to the first N of the list
const ONLY = process.env.LANGSHOTS_STORIES?.split(',');
const LIMIT = Number(process.env.LANGSHOTS_LIMIT) || 0;

test.afterAll(() => {
  finishRun();
});

for(let part = 0; part < PARTS; ++part) test(`popup stories (part ${part + 1}/${PARTS})`, async({page}, testInfo) => {
  await walkSandbox(page, testInfo.project.name, {
    surface: 'popup',
    deadline: STORY_DEADLINE,
    screens: async(page) => {
      let stories = await page.evaluate(() => window.popupSandbox.list());
      if(ONLY) stories = stories.filter(({id}) => ONLY.includes(id));
      if(LIMIT) stories = stories.slice(0, LIMIT);
      return takeStoryPart(stories, part, PARTS);
    },
    item: (story) => story.id,
    show: async(page, story, mark) => {
      const opened = await openStory(page, story.id);
      mark('open');
      if(opened) throw new Error(`threw while opening: ${opened}`);
      const shown = story.surface || '.popup.active';
      await page.waitForFunction((selector) => !!document.querySelector(selector), shown, {timeout: SHOWN_TIMEOUT});
      return shown;
    },
    hide: (page, story) => closeStory(page, story, {timeout: CLOSE_TIMEOUT})
  });
});
