/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import fetchArrayBuffer from '@helpers/fetchArrayBuffer';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {
  deleteInstalledFile,
  getServingDocument,
  type InstalledFile,
  readInstalledFile
} from '@lib/dictation/tinyasr/modelStore';

export class ModelError extends Error {}

export async function compile(url: string) {
  try {
    return await WebAssembly.compileStreaming(fetch(url));
  } catch{
    // Compile the bytes directly if the server sends a MIME type that compileStreaming rejects.
    return WebAssembly.compile(await fetchArrayBuffer(url));
  }
}

export function decompressedStream(buffer: ArrayBuffer) {
  return new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
}

export async function readFile(lineId: string) {
  const read = await readInstalledFile(lineId);
  if(!read) throw new ModelError(`${lineId} is not on the device`);
  return read;
}

/** The engine itself failed, not the file it read (no memory): nothing is deleted for it. */
function isMemoryFailure(err: unknown) {
  const message = String((err as Error)?.message ?? err);
  return /\bno memory\b/i.test(message) || (err instanceof RangeError && /memory|allocat/i.test(message));
}

export type BrokenFile = {lineId: string, documentId: string};

/** A file that is there but does not unpack or load is deleted so the next session downloads it again; a failure for lack of memory deletes nothing. */
export async function asModelError<T>(lineId: string, file: InstalledFile, run: () => Promise<T>, blame?: (err: unknown) => BrokenFile) {
  try {
    return await run();
  } catch(err) {
    if(isMemoryFailure(err)) throw err;
    const broken = blame?.(err) ?? {lineId, documentId: file.documentId};
    await deleteInstalledFile(broken.lineId, broken.documentId).catch(() => {});
    throw new ModelError(`${broken.lineId}: ${(err as Error)?.message || err}`);
  }
}

export async function unpack(lineId: string) {
  const {file, buffer} = await readFile(lineId);
  const bytes = file.gzip ?
    await asModelError(lineId, file, async() => new Uint8Array(await new Response(decompressedStream(buffer)).arrayBuffer())) :
    new Uint8Array(buffer);
  return {file, bytes};
}

export type KeptHelper<T> = {documentId: string, promise: Promise<T>};

export async function getHelper<T>(
  lineId: string,
  get: () => KeptHelper<T>,
  set: (kept: KeptHelper<T>) => void,
  load: () => Promise<T>
) {
  const documentId = await getServingDocument(lineId);
  const kept = get();
  if(kept && kept.documentId === documentId) return kept.promise;
  const promise = forgetFailedRequest(load(), () => get()?.promise, () => set(undefined));
  set({documentId, promise});
  return promise;
}
