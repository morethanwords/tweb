import DropdownHover from '@helpers/dropdownHover';

vi.mock('@components/appNavigationController', () => ({default: {
  pushItem: vi.fn(),
  removeItem: vi.fn()
}}));
vi.mock('@environment/touchSupport', () => ({default: true}));

class SlidingDropdown extends DropdownHover {
  protected getCloseDelay() {
    return 250;
  }
}

afterEach(() => vi.useRealTimers());

async function openThenClose() {
  vi.useFakeTimers();
  const element = document.createElement('div');
  element.style.display = 'none';
  const dropdown = new SlidingDropdown({element});
  await dropdown.toggle(true);
  await dropdown.toggle(false);
  return {element, dropdown};
}

it('keeps the panel laid out until its closing slide ends', async() => {
  const {element, dropdown} = await openThenClose();
  const closed = vi.fn();
  dropdown.addEventListener('closed', closed);
  vi.advanceTimersByTime(249);
  expect(element.style.display).toBe('');
  expect(closed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(element.style.display).toBe('none');
  expect(closed).toHaveBeenCalledOnce();
});

// * the touch button toggles without saying which way: the panel still laid out is closed all the same
it.each([true, undefined])('opens a panel pressed again during its closing slide (toggle(%s))', async(enable) => {
  const {element, dropdown} = await openThenClose();
  vi.advanceTimersByTime(100);
  await dropdown.toggle(enable);
  vi.advanceTimersByTime(300);
  expect(element.style.display).toBe('');
  expect(dropdown.isActive()).toBe(true);
});
