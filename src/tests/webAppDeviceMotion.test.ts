import '@helpers/peerIdPolyfill';
import {constructWebApp, importWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';

let WebApp: typeof import('@components/webApp')['default'];
let WAIT: number;

beforeAll(async() => {
  WebApp = await importWebApp();
  ({DEVICEMOTION_TIMEOUT: WAIT} = await import('@components/webApp'));
}, 180_000);

beforeEach(() => {
  vi.useFakeTimers();
  // * the page has been open a while (the fake clock starts at 0): the first reading is not too soon after the last
  vi.advanceTimersByTime(5000);
  constructWebApp(WebApp);
  webAppBridge.listeners.web_app_start_gyroscope({refresh_rate: 50});
});

afterEach(() => {
  webAppBridge.listeners.web_app_stop_gyroscope();
  webAppBridge.listeners.web_app_stop_accelerometer();
  vi.useRealTimers();
});

function deviceMotion(fields: {rotationRate: any, acceleration: any}) {
  const event = new Event('devicemotion');
  Object.assign(event, fields);
  window.dispatchEvent(event);
}

const ROTATION = {alpha: 1, beta: 2, gamma: 3};
const NO_SENSORS = {rotationRate: null as any, acceleration: null as any};
const GYROSCOPE_ONLY = {rotationRate: ROTATION, acceleration: null as any};
const sent = () => webAppBridge.dispatched.map(({type, data}) => data?.error ? `${type}:${data.error}` : type);

describe('a mini app reading the motion sensors', () => {
  test('a gyroscope the device has not fails once its time is up, and its empty readings are not passed on', () => {
    deviceMotion(NO_SENSORS);
    vi.advanceTimersByTime(WAIT);
    deviceMotion(NO_SENSORS);
    vi.advanceTimersByTime(WAIT);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED']);
  });

  test('a gyroscope whose first sample is incomplete starts with its first whole reading', () => {
    deviceMotion({rotationRate: {alpha: null, beta: null, gamma: null}, acceleration: null});
    deviceMotion(GYROSCOPE_ONLY);
    vi.advanceTimersByTime(WAIT);

    expect(sent()).toEqual(['gyroscope_started', 'gyroscope_changed']);
  });

  test('the accelerometer it has not fails, while the gyroscope it has starts and goes on', () => {
    webAppBridge.listeners.web_app_start_accelerometer({refresh_rate: 50});

    deviceMotion(GYROSCOPE_ONLY);
    vi.advanceTimersByTime(WAIT);
    deviceMotion(GYROSCOPE_ONLY);

    expect(sent()).toEqual(['gyroscope_started', 'gyroscope_changed', 'accelerometer_failed:UNSUPPORTED', 'gyroscope_changed']);
  });

  test('a gyroscope that failed for want of readings starts when one comes later', () => {
    vi.advanceTimersByTime(WAIT);
    deviceMotion(GYROSCOPE_ONLY);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED', 'gyroscope_started', 'gyroscope_changed']);
  });

  test('an accelerometer asked for with no rate starts like any other', () => {
    webAppBridge.listeners.web_app_start_accelerometer({});
    deviceMotion({rotationRate: null, acceleration: {x: 1, y: 2, z: 3}});

    expect(sent()).toEqual(['accelerometer_started', 'accelerometer_changed']);
  });

  test('starting the accelerometer leaves the gyroscope its own time to answer', () => {
    vi.advanceTimersByTime(WAIT - 200);
    webAppBridge.listeners.web_app_start_accelerometer({refresh_rate: 50});
    vi.advanceTimersByTime(200);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED']);
  });
});
