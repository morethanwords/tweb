import type ApiManagerMethods from '@appManagers/apiManagerMethods';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';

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
