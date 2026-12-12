// Caps the whole wait: a blob: URL that neither resolves nor rejects must not hold the bootstrap up.
const PROBE_TIMEOUT = 3000;

async function canLoad(url: string) {
  let timeout: ReturnType<typeof setTimeout>;
  try {
    const response = await Promise.race([
      fetch(url),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), PROBE_TIMEOUT);
      })
    ]);

    response?.body?.cancel();
    return !!response?.ok;
  } catch(err) {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * WebKit sometimes hands back a blob: URL this tab cannot load, and the worker built from it never comes up,
 * silently. Probes it and falls back to a tab-local URL for the same blob, keeping the pool's width and order.
 */
export default async function usableWorkerURL(
  url: string,
  blob: Blob,
  onFallback?: (url: string) => void
): Promise<string> {
  if(!url.startsWith('blob:') || await canLoad(url)) {
    return url;
  }

  onFallback?.(url);
  return URL.createObjectURL(blob);
}
