// * imported first by a test of a module whose graph starts the app's workers on import (wrapRichText's) or builds the
// * sidebars (messageForReply's, a tab's): neither is the test's
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarLeft', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarRight', () => import('@/tests/mocks/stubModule'));
