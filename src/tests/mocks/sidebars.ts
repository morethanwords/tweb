// * imported first by a test of a module whose graph builds the sidebars (messageForReply's, a tab's): they are not the
// * test's
vi.mock('@components/sidebarLeft', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarRight', () => import('@/tests/mocks/stubModule'));
