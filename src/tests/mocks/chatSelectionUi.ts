/**
 * What the chat's selection (`@components/chat/selection`) pulls in and a page without the app cannot load. Import it
 * before the selection; the popups it opens, its transitions and its click wiring are each test's own to mock.
 */

vi.hoisted(() => {
  vi.stubGlobal('Worker', class Worker {});
  vi.stubGlobal('IntersectionObserver', class IntersectionObserver {
    public observe() {}
    public unobserve() {}
    public disconnect() {}
  });
  vi.stubGlobal('CSS', {supports: () => false});
});

vi.mock('@components/button', () => ({default: () => document.createElement('button')}));
vi.mock('@components/buttonIcon', () => ({default: () => document.createElement('button')}));
vi.mock('@components/checkboxField', () => ({
  default: class CheckboxField {
    public input = document.createElement('input');
    public label = document.createElement('span');

    constructor() {
      this.label.classList.add('checkbox-field');
      this.input.type = 'checkbox';
      this.input.classList.add('checkbox-field-input');
      this.label.append(this.input);
    }
  }
}));
vi.mock('@components/popups/forward', () => ({default: vi.fn()}));
vi.mock('@components/popups/reportAd', () => ({showSelectedMessagesReport: vi.fn()}));
vi.mock('@components/popups/sendNow', () => ({default: class PopupSendNow {}}));
vi.mock('@components/appNavigationController', () => ({default: {pushItem: vi.fn(), removeByType: vi.fn()}}));
vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@lib/langPack', () => ({
  default: {format: (key: string) => key},
  i18n: (key: string) => document.createTextNode(key),
  _i18n: vi.fn()
}));
vi.mock('@helpers/dom/attachContextMenuListener', () => ({attachContextMenuListener: vi.fn()}));
vi.mock('@lib/appImManager', () => ({default: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getMidsByGroupedId: vi.fn(() => [])}}));
vi.mock('@environment/standalone', () => ({default: false}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
