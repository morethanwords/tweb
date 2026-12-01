import '@/tests/mocks/chatInputEditorEngineUi';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';

// A date shown as other text ("yesterday") is read back as the text the message has there, whatever that text is.
function readBack(originalText: string, shownText: string) {
  const date = document.createElement('span');
  date.classList.add('formatted-date');
  date.dataset.originalText = originalText;
  date.dataset.fakeText = shownText;
  date.textContent = shownText;

  const container = document.createElement('div');
  container.append('on ', date, ' at noon');
  return getRichValueWithCaret(container, true, false);
}

describe('getRichElementValue: formatted dates', () => {
  it('gives back the message\'s text in place of the date shown', () => {
    const {value, entities} = readBack('1 Jan', 'yesterday');
    expect(value).toBe('on 1 Jan at noon');
    expect(entities).toMatchObject([{_: 'messageEntityFormattedDate', offset: 3, length: 5}]);
  });

  it('gives that text back as it is, dollar signs and all', () => {
    const originalText = '$& $$5 $\'$`';
    const {value, entities} = readBack(originalText, 'yesterday');
    expect(value).toBe(`on ${originalText} at noon`);
    expect(entities).toMatchObject([{_: 'messageEntityFormattedDate', offset: 3, length: originalText.length}]);
  });
});
