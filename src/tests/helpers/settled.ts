// * whether a promise has been fulfilled by the next turn of the timers
export default async function settled(promise: Promise<unknown>) {
  let done = false;
  promise.then(() => done = true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}
