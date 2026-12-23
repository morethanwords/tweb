/**
 * The bytes of a file; a response that is not OK is an error, naming the url and the status. `signal` calls the fetch
 * off.
 */
export default async function fetchArrayBuffer(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, {signal});
  if(!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  return response.arrayBuffer();
}
