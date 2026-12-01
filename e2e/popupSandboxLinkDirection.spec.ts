import {expect} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

/*
 * A link that reads as its address reads left to right as the address does, whatever is around it: a direction
 * override before it, or a right-to-left line it stands in. Its first character is drawn left of its last, and of an
 * address in two runs (split by a right-to-left mark) the first run stays on the left. How a line is ordered is the
 * browser's, so the app's own markup is laid out and measured.
 */

const ADDRESS = 'https://link.example/=txen?nigol/gro.rehto//:sptth';
const SPLIT = 'https://link.example/\u200fhttps://other.example/login';

test('a text link that reads as its address is laid out left to right', async({page}) => {
  await preparePopupSandbox(page, false);

  const result = await page.evaluate(async([address, split]) => {
    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');

    const draw = (before: string, url: string, dir: string) => {
      const line = document.createElement('div');
      line.dir = dir;
      line.className = 'message';
      line.style.cssText = 'position: fixed; left: 20px; width: 760px; font-size: 14px; white-space: nowrap';
      line.append(wrapRichText(before + url, {entities: [{_: 'messageEntityTextUrl', offset: before.length, length: url.length, url}]}));
      document.body.append(line);
      return line.querySelector('a');
    };

    // the left of the character at `index` of the link's text
    const leftOf = (link: HTMLAnchorElement, index: number) => {
      const range = document.createRange();
      const text = link.firstChild as Text;
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      return range.getBoundingClientRect().left;
    };

    const overridden = draw('Confirm at \u202e', address, 'auto');
    const rtlLine = draw('קישור: ', split, 'rtl');
    return {
      overridden: leftOf(overridden, 0) < leftOf(overridden, address.length - 1),
      rtlLine: leftOf(rtlLine, 0) < leftOf(rtlLine, split.indexOf('other'))
    };
  }, [ADDRESS, SPLIT]);

  expect(result).toEqual({overridden: true, rtlLine: true});
});
