import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {makePaymentForm} from '@/tests/mocks/paymentForm';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({processInvoiceLink: vi.fn()}));
registerHotReloadGuard({internalLinkProcessor: {processInvoiceLink: mocks.processInvoiceLink} as any});

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

// * a mini app that asks again for a payment form still open gets the same form (the link processor keeps one a slug),
// * and hears of its end once, as from one form
test('a mini app asking twice for a form still open is told once of its end', async() => {
  const form = makePaymentForm();
  mocks.processInvoiceLink.mockReturnValue(Promise.resolve(form));
  openWebApp(WebApp, BOT_ID, {});

  webAppBridge.listeners.web_app_open_invoice({slug: 'abc'});
  webAppBridge.listeners.web_app_open_invoice({slug: 'abc'});
  await pause(0);
  form.dispatchEvent('finish', 'cancelled');

  expect(webAppBridge.dispatched.filter(({type}) => type === 'invoice_closed')).toEqual([
    {type: 'invoice_closed', data: {slug: 'abc', status: 'cancelled'}}
  ]);
});
