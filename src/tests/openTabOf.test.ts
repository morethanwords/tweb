import openTabOf from '@components/openTabOf';
import {makeTabStackSlider} from '@/tests/helpers/tabStackSlider';

class EditTab {
  payload: PeerId;

  open(id: PeerId) {
    this.payload = id;
  }
}

let slider: ReturnType<typeof makeTabStackSlider>;
const open = (id: number) => openTabOf(Object.assign(slider, {closeTabIfOpen: slider.removeTabFromHistory}) as any, EditTab as any, id as PeerId);

beforeEach(() => {
  slider = makeTabStackSlider();
});

test('the form of another person left open gives way to the one asked for', async() => {
  await open(1);
  await open(2);
  expect(slider.history).toEqual([expect.objectContaining({payload: 2})]);
});

test('the form of the same person comes back from under what was opened over it', async() => {
  await open(2);
  const [opened] = slider.history;
  slider.history.push({});
  await open(2);
  expect(slider.createTab).toHaveBeenCalledTimes(1);
  expect(slider.closeTabsUntilTab).toHaveBeenCalledWith(opened);
});
