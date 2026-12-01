import type ApiManagerMethods from '@appManagers/apiManagerMethods';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';

// * A request kept by invokeApiCacheable with no time of its own (a language pack, the countries, the peer colors, the
// * gift codes' options) is kept for the session. Its failure was kept too: one refused answer - a language picked
// * while the server said to wait - came back for every later call, and the language could not be switched until a
// * reload. A failure is kept no longer than an answer would be: for its time, or not at all.

const makeMethods = () => {
  const invokeApi = vi.fn()
  .mockRejectedValueOnce({type: 'FLOOD_WAIT_30'})
  .mockResolvedValue({_: 'langPackDifference', strings: []});
  const params = {lang_code: 'de', lang_pack: 'web'};
  return {methods: makeApiManagerMethods(invokeApi) as ApiManagerMethods, invokeApi, params};
};

test('a failed request kept for the session is asked again', async() => {
  const {methods, invokeApi, params} = makeMethods();

  await expect(methods.invokeApiCacheable('langpack.getLangPack', params)).rejects.toMatchObject({type: 'FLOOD_WAIT_30'});
  await expect(methods.invokeApiCacheable('langpack.getLangPack', params)).resolves.toMatchObject({_: 'langPackDifference'});
  expect(invokeApi).toHaveBeenCalledTimes(2);

  // * the answer is what is kept
  await methods.invokeApiCacheable('langpack.getLangPack', params);
  expect(invokeApi).toHaveBeenCalledTimes(2);
});

test('a failed request kept for a time is kept for that time, as an answer would be', async() => {
  vi.useFakeTimers();
  try {
    const {methods, invokeApi, params} = makeMethods();

    await expect(methods.invokeApiCacheable('langpack.getLangPack', params, {cacheSeconds: 60})).rejects.toBeTruthy();
    await expect(methods.invokeApiCacheable('langpack.getLangPack', params, {cacheSeconds: 60})).rejects.toBeTruthy();
    expect(invokeApi).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60e3);
    await expect(methods.invokeApiCacheable('langpack.getLangPack', params, {cacheSeconds: 60})).resolves.toBeTruthy();
    expect(invokeApi).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
