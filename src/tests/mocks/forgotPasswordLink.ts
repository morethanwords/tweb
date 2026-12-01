/**
 * `@components/sidebarLeft/tabs/2fa/forgotPasswordLink` without its popups: an empty container.
 * `vi.mock('@components/sidebarLeft/tabs/2fa/forgotPasswordLink', () => import('@/tests/mocks/forgotPasswordLink'))`
 */
export class ForgotPasswordLink {
  public container = document.createElement('div');
  public cleanup() {}
}
