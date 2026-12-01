import {beforeAll, describe, expect, it, vi} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import createMiddleware from '@helpers/solid/createMiddleware';

vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));

stubBrowserGlobals();
let InputStarsField: typeof import('@components/popups/makePaid').InputStarsField;
beforeAll(async() => {
  ({InputStarsField} = await import('@components/popups/makePaid'));
});

function type(max: number, text: string) {
  const values: number[] = [];
  const field = InputStarsField({middleware: createMiddleware().get(), max, onValue: (value) => values.push(value)});
  (field.input as HTMLInputElement).value = text;
  field.input.dispatchEvent(new Event('input'));
  return {shown: field.value, last: values[values.length - 1]};
}

// * The price of paid media: what is typed or pasted stays a whole number of stars, no more than the maximum
describe('the stars field', () => {
  it.each([
    ['takes a pasted number too long for a digit string as the maximum', '1000000000000000000000', '10000', 10000],
    ['keeps a number within the maximum', '0150', '150', 150],
    ['caps a number over the maximum', '99999', '10000', 10000],
    ['clears what is not a number', 'Infinity', '', 0]
  ])('%s', (_name, text, shown, last) => {
    expect(type(10000, text)).toEqual({shown, last});
  });
});
