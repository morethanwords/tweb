import {join} from 'node:path';

// Playwright loads this folder as CommonJS, where `import.meta` is a syntax error; bare Node as ES modules, which have no `__dirname`
export const SIM_ROOT = typeof(__dirname) === 'undefined' ? join(process.cwd(), 'src/tests/sim/mtproto') : __dirname;
