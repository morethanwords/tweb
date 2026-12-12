import flushTimers from '@/tests/helpers/flushTimers';

export default async function collectUnhandledRejections(run: () => Promise<any>) {
  const unhandled: any[] = [];
  const onUnhandled = (reason: any) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    await run();
    await flushTimers();
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }

  return unhandled;
}
