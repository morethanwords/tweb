/*
 * A mini app's gyroscope and accelerometer (web_app_start_gyroscope / _accelerometer) are read from devicemotion, whose
 * rotationRate and acceleration are null on a device without the sensor (DeviceMotionEvent), and may be incomplete in
 * the first samples (Firefox fires before every sensor has a reading). A sensor is told it started by its first whole
 * reading, and fails as UNSUPPORTED if none came in time; the other sensor is told about all the same. Before, the
 * handler threw on a null reading at every event, and a sensor without data in the first sample stopped the other's
 * answer.
 */
import '@helpers/peerIdPolyfill';
import {constructWebApp, importWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';

let WebApp: typeof import('@components/webApp')['default'];
// * the time a sensor is given to answer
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
// * a reading of a device with a gyroscope and no accelerometer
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

  // * a hidden tab gets no motion events: the time running out there says nothing of the sensor
  test('a gyroscope that failed for want of readings starts when one comes later', () => {
    vi.advanceTimersByTime(WAIT);
    deviceMotion(GYROSCOPE_ONLY);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED', 'gyroscope_started', 'gyroscope_changed']);
  });

  // * refresh_rate is optional (1000 ms when left out)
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
