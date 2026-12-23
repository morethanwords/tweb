import {createSignal, For} from 'solid-js';
import {render} from 'solid-js/web';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {emitResize, observed} from '@/tests/mocks/resizeObserver';
import I18n from '@lib/langPack';
import {doubleRaf} from '@helpers/schedulers';
import {setAppWindow} from '@helpers/appWindow';
import {drawnByHand, tabFrame} from '@/tests/helpers/animationFrames';

// * its workers are not needed here
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
const scrollToChip = vi.hoisted(() => vi.fn());
vi.mock('@helpers/fastSmoothScroll', () => ({default: scrollToChip}));
const cancelScroll = vi.hoisted(() => vi.fn());
vi.mock('@helpers/animation', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/animation')>(),
  cancelAnimationByKey: cancelScroll
}));

let ChipTabs: typeof import('@components/chipTabs')['ChipTabs'];
let ChipTab: typeof import('@components/chipTabs')['ChipTab'];

beforeAll(async() => {
  stubBrowserGlobals();
  ({ChipTabs, ChipTab} = await import('@components/chipTabs'));
}, 60_000);

const VALUES = ['a', 'b', 'c', 'd'];
const CHOSEN = 'b';
const CHIP_WIDTH = 80, CHIP_STEP = 100, CHIP_HEIGHT = 40;
const STRIP_WIDTH = VALUES.length * CHIP_STEP;
const makeChips = () => VALUES.map((value) => ({value}));
const GROWTH = 24;
let grown = 0;
let scrolled = 0, chosenShrink = 0;

function chipRect(this: Element) {
  const value = (this as HTMLElement).dataset?.value;
  const index = VALUES.indexOf(value);
  if(index === -1) return new DOMRect(0, 0, STRIP_WIDTH, CHIP_HEIGHT);
  const position = I18n.getIsRTL() ? VALUES.length - 1 - index : index;
  const width = CHIP_WIDTH + (index === 0 ? grown : 0) - (value === CHOSEN ? chosenShrink : 0);
  return new DOMRect(position * CHIP_STEP + (index > 0 ? grown : 0) - scrolled, 0, width, CHIP_HEIGHT);
}

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  I18n.forceRTL(undefined);
  grown = scrolled = chosenShrink = 0;
  vi.restoreAllMocks();
  scrollToChip.mockClear();
  cancelScroll.mockClear();
});

async function inPip(run: (runFrames: () => void) => unknown) {
  const pip = {requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}} as unknown as Window;
  const runFrames = drawnByHand(pip);
  setAppWindow(pip);
  try {
    await run(runFrames);
  } finally {
    setAppWindow(window);
  }
}

async function mountStrip(
  value: () => string = () => CHOSEN,
  chips: () => {value: string}[] = makeChips
) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(chipRect);
  I18n.forceRTL(false);
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => (
    <ChipTabs value={value()} view="surface" onChange={() => {}}>
      <For each={chips()}>{(chip) => <ChipTab value={chip.value}>{chip.value}</ChipTab>}</For>
    </ChipTabs>
  ), container);
  const chip = (chipValue: string) => container.querySelector<HTMLElement>(`[data-value="${chipValue}"]`);
  const strip = chip('a').parentElement;
  await doubleRaf();
  const mark = [...strip.children as HTMLCollectionOf<HTMLElement>].find((element) => element.style.width);
  const expectMarkLeft = async(left: number) => {
    await doubleRaf();
    expect(mark?.style.left).toBe(`${left}px`);
  };

  await expectMarkLeft(CHIP_STEP);
  return {container, strip, mark, chip, expectMarkLeft};
}

describe('the chosen chip\'s mark', () => {
  test('goes with the chip when the language\'s direction flips while the chips stand', async() => {
    const {expectMarkLeft} = await mountStrip();

    for(const [isRTL, left] of [[true, 2 * CHIP_STEP], [false, CHIP_STEP]] as const) {
      I18n.forceRTL(isRTL);
      await expectMarkLeft(left);
    }
  });

  test('goes to the chip the value is when it changes after a chip is pressed, before the mark moved', async() => {
    const [value, setValue] = createSignal(CHOSEN);
    const {chip, expectMarkLeft} = await mountStrip(value);

    emitResize(chip('a'));
    chip('c').click();
    setValue('d');
    await expectMarkLeft(3 * CHIP_STEP);
  });

  async function growFirstChip(growth: number) {
    const {container, expectMarkLeft} = await mountStrip();
    const chips = [...container.querySelectorAll('[data-value]')];
    grown = growth;
    const observer = emitResize(chips[0]);
    // * the chips are watched for their size, and nothing else of the strip: the mark animates its own width, and
    // * watched it would measure itself every frame
    expect(observed(observer).filter((element) => container.contains(element))).toEqual(chips);

    await expectMarkLeft(CHIP_STEP + growth);
  }

  test('goes with the chip when a chip before it grows (a count shows up in it)', async() => {
    await growFirstChip(GROWTH);
  });

  test('stands under the chip when its new width brings the strip\'s scroll back', async() => {
    const {strip, mark, chip, expectMarkLeft} = await mountStrip();

    const SCROLL = 30, SHRINK = 10;
    scrolled = SCROLL;
    chosenShrink = SHRINK;
    Object.defineProperty(strip, 'scrollLeft', {configurable: true, get: () => mark.style.width === `${CHIP_WIDTH - SHRINK}px` ? 0 : SCROLL});
    emitResize(chip(CHOSEN));
    await expectMarkLeft(CHIP_STEP);
  });

  test('follows the chip out of sight without scrolling the strip after it: only choosing a chip shows it', async() => {
    await growFirstChip(STRIP_WIDTH);
    expect(scrollToChip).not.toHaveBeenCalled();
  });

  test('follows a chip put in anew where one of its value stood (renamed) without scrolling the strip after it', async() => {
    const [chips, setChips] = createSignal(makeChips());
    const {expectMarkLeft} = await mountStrip(undefined, chips);

    scrolled = STRIP_WIDTH;
    setChips((chips) => chips.map((chip) => chip.value === CHOSEN ? {...chip} : chip));
    await expectMarkLeft(CHIP_STEP - scrolled);
    expect(scrollToChip).not.toHaveBeenCalled();
  });

  test('chosen out of sight in Document PiP, the mark goes in its frames and the strip to the chip at once: the tab under it runs none', async() => {
    const {chip, mark} = await mountStrip();
    await inPip(async(runFrames) => {
      scrolled = STRIP_WIDTH;
      chip('c').click();
      // * two of the tab's own frames: in jsdom they go on while the app is in a window of its own
      await tabFrame();
      await tabFrame();
      expect(scrollToChip).not.toHaveBeenCalled();

      runFrames();
      expect(mark.style.left).toBe(`${2 * CHIP_STEP - scrolled}px`);
      expect(scrollToChip).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({element: chip('c'), forceDuration: 0}));
    });
  });

  test('chosen in view in Document PiP while the strip still waits for the tab to scroll to a chip chosen before: that scroll is called off', async() => {
    const {chip, strip} = await mountStrip();
    scrolled = STRIP_WIDTH;
    chip('c').click();
    await doubleRaf();
    expect(scrollToChip).toHaveBeenCalledOnce();

    await inPip((runFrames) => {
      scrolled = 0;
      cancelScroll.mockClear();
      chip('a').click();
      runFrames();
      expect(scrollToChip).toHaveBeenCalledOnce();
      expect(cancelScroll).toHaveBeenCalledExactlyOnceWith(strip);
    });
  });
});
