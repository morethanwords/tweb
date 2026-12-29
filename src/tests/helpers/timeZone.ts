/** A test may set `process.env.TZ`: it is put back after each */
export default function restoreTimeZone() {
  const tz = process.env.TZ;
  afterEach(() => {
    if(tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
}
