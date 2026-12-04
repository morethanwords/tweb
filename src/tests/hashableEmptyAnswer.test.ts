/*
 * A list asked for with the hash of the one kept here comes back as NotModified while it is the same, and the kept one
 * is given. An emptied list has no hash: kept under the hash of the list before it, the next NotModified — the list
 * back as it was — gave the empty one (all sticker sets taken out on another device, then one put back: none shown).
 */

import {describe, expect, it, vi} from 'vitest';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import type ApiManagerMethods from '@appManagers/apiManagerMethods';

describe('invokeApiHashable', () => {
  it('gives the list as it is after an empty one, when the server has it back as it was before', async() => {
    // * the server's list, and its hash (0 for an empty one)
    let server = {hash: 111, sets: ['A']};
    const invokeApi = vi.fn(async(_method: string, params: {hash?: number}) => {
      return server.hash && params.hash === server.hash ?
        {_: 'messages.allStickersNotModified'} :
        {_: 'messages.allStickers', hash: server.hash, sets: server.sets};
    });
    // * typed by the methods it is used for: the helper's intersection with private fields reads as never
    const api = makeApiManagerMethods(invokeApi) as any as Pick<ApiManagerMethods, 'invokeApiHashable'>;
    // * processed as the managers do: the processed answer is what is kept
    const get = () => api.invokeApiHashable({method: 'messages.getAllStickers', processResult: (result: unknown) => result}) as Promise<any>;

    expect((await get()).sets).toEqual(['A']);

    server = {hash: 0, sets: []};
    expect((await get()).sets).toEqual([]);

    server = {hash: 111, sets: ['A']};
    expect((await get()).sets).toEqual(['A']);
    // * asked with no hash of a list it no longer had
    expect(invokeApi.mock.calls[2][1].hash).toBeFalsy();
  });

  it('keeps a list a later answer kept, when an empty answer of an earlier request comes after it', async() => {
    const answers: Array<{resolve: (value: any) => void, hash?: number}> = [];
    const invokeApi = vi.fn((_method: string, params: {hash?: number}) => new Promise((resolve) => answers.push({resolve, hash: params.hash})));
    const api = makeApiManagerMethods(invokeApi) as any as Pick<ApiManagerMethods, 'invokeApiHashable'>;
    const get = (overwrite?: boolean) => api.invokeApiHashable({
      method: 'messages.getAllStickers',
      processResult: (result: unknown) => result,
      overwrite
    }) as Promise<any>;

    const first = get();
    answers[0].resolve({_: 'messages.allStickers', hash: 111, sets: ['A']});
    await first;

    // * one asked with the hash kept, then one asked anew (overwrite) while it is on its way
    const late = get();
    const fresh = get(true);
    answers[2].resolve({_: 'messages.allStickers', hash: 222, sets: ['B']});
    await fresh;
    answers[1].resolve({_: 'messages.allStickers', hash: 0, sets: []});
    await late;

    void get();
    expect(answers[3].hash).toBe(222);
  });

  it('asks anew when told to, also while a request is on its way with no hash, as after an emptied list', async() => {
    const answers: Array<{resolve: (value: any) => void, hash?: number}> = [];
    const invokeApi = vi.fn((_method: string, params: {hash?: number}) => new Promise((resolve) => answers.push({resolve, hash: params.hash})));
    const api = makeApiManagerMethods(invokeApi) as any as Pick<ApiManagerMethods, 'invokeApiHashable'>;
    const get = (overwrite?: boolean) => api.invokeApiHashable({
      method: 'messages.getAllStickers',
      processResult: (result: unknown) => result,
      overwrite
    }) as Promise<any>;

    const first = get();
    answers[0].resolve({_: 'messages.allStickers', hash: 111, sets: ['A']});
    await first;
    const emptied = get();
    answers[1].resolve({_: 'messages.allStickers', hash: 0, sets: []});
    await emptied;

    // * one asked as usual, then one asked anew while it is on its way (a set added on another device): the server's
    // * new list, not the empty one the first is bringing
    const usual = get();
    const fresh = get(true);
    // * and a second refresh while the first is on its way shares it
    const fresh2 = get(true);
    expect(invokeApi).toHaveBeenCalledTimes(4);
    answers[3].resolve({_: 'messages.allStickers', hash: 333, sets: ['C']});
    expect((await fresh).sets).toEqual(['C']);
    expect((await fresh2).sets).toEqual(['C']);
    answers[2].resolve({_: 'messages.allStickers', hash: 0, sets: []});
    await usual;

    void get();
    expect(answers[4].hash).toBe(333);
  });
});
