import noop from '@helpers/noop';

// * an avatar with its picture there at once, and nothing drawn: `vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'))`
export const avatarNew = () => ({node: document.createElement('div'), readyThumbPromise: Promise.resolve()});
export const wrapPhotoToAvatar = noop;
