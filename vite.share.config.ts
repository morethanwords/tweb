/*
 * The dev server `start-preview.sh --share` runs for a person outside, at an address with no sign-in
 * in front of it. Nothing is put into the page — whoever opens it signs in to Telegram with their
 * own account — and nothing is built: the plain dev server with hot reload, locally and remotely.
 *
 * Such an address answers anyone who has it, so the server serves only what the app loads: its
 * page, its service worker, its sources, its packages, public/ and its own deps cache. The rest of
 * the checkout — notes kept on the machine, the worktrees under .claude/, the auth seeds in tmp/,
 * test results with screenshots of a signed-in account — answers 403, by URL and by /@fs/.
 *
 * The checkout shared is TWEB_SHARE_CHECKOUT (`--share --checkout <dir>`), this one by default, and
 * its own vite.config.ts is the base: a worktree whose branch predates --share is shared as it is —
 * and may predate the base config's guards too, which is why none of them is relied on here.
 */
import {defineConfig, loadConfigFromFile, mergeConfig} from 'vite';
import {existsSync, realpathSync} from 'fs';
import {resolve} from 'path';

const SERVED = ['index.html', 'sw.ts', 'src', 'public'];
// Vite's own list of secrets and the base config's additions: a deny list in a config replaces
// Vite's rather than adding to it, and a worktree's config may have none
const SECRETS = ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**'];

export default defineConfig(async(env) => {
  const checkout = resolve(process.env.TWEB_SHARE_CHECKOUT || __dirname);
  const loaded = await loadConfigFromFile(env, resolve(checkout, 'vite.config.ts'), checkout);
  if(!loaded) throw new Error(`no vite.config.ts in ${checkout}`);
  const baseFiles = new Set(loaded.dependencies.map((file) => resolve(checkout, file)));
  // a cache of its own, as every preview has (vite.preview.config.ts): node_modules can be a link
  // into the main checkout
  const cacheDir = resolve(checkout, 'tmp/vite-preview-cache', 'share-' + (process.env.TWEB_SHARE_PORT || 'dev'));

  const config = mergeConfig(loaded.config, {
    root: checkout,
    cacheDir,
    server: {fs: {deny: SECRETS}},
    plugins: [{
      name: 'share-server',
      configureServer(server: any) {
        // Vite's /__open-in-editor opens a file in an editor on this machine, ahead of every fs
        // check: not a thing to hand whoever has the address
        server.middlewares.use('/__open-in-editor', (_req: any, res: any) => {
          res.statusCode = 404;
          res.end();
        });

        // Vite restarts on an edit of its config and what that imports; the checkout's config is
        // loaded here instead, so an edit of it restarts the server the same way
        server.watcher.add([...baseFiles]);
        server.watcher.on('change', (file: string) => {
          if(baseFiles.has(resolve(file))) server.restart();
        });
      }
    }]
  });

  // Served from: exactly these, by name — not the base config's list, which mergeConfig would only
  // add to. That one is the workspace Vite finds, and for a worktree with no pnpm-workspace.yaml of
  // its own it is the whole main checkout, tmp/ and its auth seeds included. node_modules both as
  // the checkout names it and where it really is: a worktree's is a link into the main checkout's.
  const modules = resolve(checkout, 'node_modules');
  config.server.fs.allow = [
    ...SERVED.map((name) => resolve(checkout, name)),
    ...(existsSync(modules) ? [modules, realpathSync(modules)] : []),
    cacheDir
  ];
  return config;
});
