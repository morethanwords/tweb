// * imported first by a test of a module whose graph starts the app's workers on import (wrapRichText's) or builds the
// * sidebars (messageForReply's, a tab's): neither is the test's
import '@/tests/mocks/sidebars';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
