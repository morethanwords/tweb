import {createRequire} from 'module';

const require = createRequire(import.meta.url);

export default function settingsSearchPlugin() {
  const GENERATOR = '../src/scripts/generate_settings_search.js';

  // Reloaded per run so editing the extractor itself takes effect without
  // restarting the dev server.
  const loadGenerator = () => {
    delete require.cache[require.resolve(GENERATOR)];
    return require(GENERATOR).generate;
  };

  let inputs = new Set();
  // `vite build --watch` starts a build on every edit, and parsing the tabs costs
  // most of a second: only an edit to one of the inputs makes it worth it.
  let stale = true;

  const run = () => {
    try {
      const {sections, entries, changed, inputs: read} = loadGenerator()();
      inputs = new Set(read);
      stale = false;
      if(changed) console.log(`[settings-search] ${sections.length} sections, ${entries.length} entries`);
    } catch(err) {
      console.error('[settings-search] failed to generate the index:', err.message);
    }
  };

  let timeout;
  const runSoon = () => {
    clearTimeout(timeout);
    timeout = setTimeout(run, 200);
  };
  let isBundledDev = false;

  return {
    name: 'tweb:settings-search-index',
    enforce: 'pre',
    configResolved(config) {
      isBundledDev = config.command === 'serve' && !!config.experimental?.bundledDev;
    },
    buildStart() {
      if(stale) run();
      // a watched build hears only of the files it watches, and the link table and
      // the extractor are in no module graph
      inputs.forEach((file) => this.addWatchFile(file));
    },
    watchChange(file) {
      if(!inputs.has(file)) return;
      stale = true;
      // Vite calls no handleHotUpdate there
      if(isBundledDev) runSoon();
    },
    handleHotUpdate({file}) {
      if(!inputs.has(file)) {
        return;
      }

      runSoon();
    }
  };
}
