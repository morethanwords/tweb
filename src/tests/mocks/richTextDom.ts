import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

// What the modules wrapRichText reaches read of the browser as they load, and jsdom lacks: imported before them
Object.defineProperty(globalThis, 'IntersectionObserver', {configurable: true, value: IntersectionObserverMock});
HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
Object.defineProperty(globalThis, 'Worker', {configurable: true, writable: true, value: class Worker {}});
Object.defineProperty(globalThis, 'CSS', {configurable: true, value: {supports: () => true}});
