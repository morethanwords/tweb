const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {execSync} = require('child_process');

const SRC_DIR = path.join(__dirname, 'src');
const LANG_FILE_NAMES = ['lang.ts', 'langSign.ts'];
const LANG_FILES = LANG_FILE_NAMES.map((name) => path.join(SRC_DIR, name));
const EDIT_FILE_PATH = path.join(SRC_DIR, 'langPackLocalVersion.ts');
const npmCmd = /^win/.test(process.platform) ? 'npm.cmd' : 'npm';

// The version moves only when the strings' hash changes: rewriting the file reloads every page served from this checkout.
const HASH_PREFIX = '// lang.ts + langSign.ts: ';

const readVersionFile = () => {
  try {
    const content = fs.readFileSync(EDIT_FILE_PATH, 'utf8');
    const version = content.match(/const langPackLocalVersion = (\d+);/);
    const hashLine = content.split('\n').find((line) => line.startsWith(HASH_PREFIX));
    return {version: version ? +version[1] : 0, hash: hashLine?.slice(HASH_PREFIX.length)};
  } catch(error) {
    return {version: 0};
  }
};

const getStringsHash = () => {
  const hash = crypto.createHash('sha1');
  for(const filePath of LANG_FILES) {
    hash.update(fs.readFileSync(filePath));
    hash.update('\0');
  }

  return hash.digest('hex');
};

let failedHash;

// Returns true when it bumped, false when the strings were unchanged, nothing when format-lang failed.
const updateVersionIfChanged = () => {
  let hash;
  try {
    hash = getStringsHash();
    // Clear the failed hash before the saved-version check so returning to the failed edit after a revert retries it.
    if(hash !== failedHash) {
      failedHash = undefined;
    }

    const {version, hash: lastHash} = readVersionFile();
    if(hash === lastHash) {
      return false;
    }

    if(hash === failedHash) {
      return;
    }

    // Publish the version only after format-lang succeeds because clients use it to invalidate their cached language pack.
    execSync(`${npmCmd} run format-lang`);
    // written whole, then renamed: the dev server reloads on this file and must never read it half-written
    const tmpPath = EDIT_FILE_PATH + '.tmp';
    fs.writeFileSync(tmpPath, `const langPackLocalVersion = ${version + 1};export default langPackLocalVersion;
${HASH_PREFIX}${hash}
`, 'utf8');
    fs.renameSync(tmpPath, EDIT_FILE_PATH);
    console.log(`✅ Version updated to ${version + 1}`);
    return true;
  } catch(error) {
    failedHash = hash;
    console.error('❌ Error updating the language pack version:', error.message);
  }
};

const checkFilesExist = () => {
  for(const filePath of LANG_FILES) {
    if(!fs.existsSync(filePath)) {
      console.error(`❌ File ${filePath} not found!`);
      return false;
    }
  }

  return true;
};

const startCheck = () => {
  if(updateVersionIfChanged() === false) {
    console.log(`📊 Current version: ${readVersionFile().version}, the strings have not changed`);
  }
};

// Vite re-evaluates the config on every dev-server restart: the watcher is made once per process, or restarts would stack them.
const WATCHING_KEY = Symbol.for('tweb.watchLangFile');

const watchLangFile = () => {
  if(!checkFilesExist()) {
    return;
  }

  startCheck();
  if(globalThis[WATCHING_KEY]) {
    return;
  }

  console.log('🔍 Watching for changes in lang files...');
  console.log(`📁 Files: ${LANG_FILES.join(', ')}`);

  // The folder, not the files: an editor that saves by renaming over the old file would leave a watcher on a file that is gone.
  const watcher = fs.watch(SRC_DIR, (eventType, filename) => {
    if(!filename || LANG_FILE_NAMES.includes(filename)) {
      setTimeout(updateVersionIfChanged, 100);
    }
  });
  watcher.on('error', (error) => {
    console.error('❌ File watching error:', error.message);
  });

  console.log('✅ Watching started. Press Ctrl+C to stop.');
  globalThis[WATCHING_KEY] = true;

  const cleanup = () => {
    console.log('\n🛑 Stopping watch...');
    watcher.close();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
};

const watchLangFileWithInterval = () => {
  if(!checkFilesExist()) {
    return;
  }

  startCheck();
  console.log('🔍 Watching for changes in lang files (interval mode)...');
  console.log(`📁 Files: ${LANG_FILES.join(', ')}`);

  const interval = setInterval(updateVersionIfChanged, 1000);

  console.log('✅ Watching started. Press Ctrl+C to stop.');

  const cleanup = () => {
    console.log('\n🛑 Stopping watch...');
    clearInterval(interval);
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
};

if(require.main === module) {
  try {
    watchLangFile();
  } catch(error) {
    console.log('⚠️ fs.watch unavailable, switching to interval mode...');
    watchLangFileWithInterval();
  }
}

module.exports = {
  watchLangFile,
  watchLangFileWithInterval,
  updateVersionIfChanged
};
