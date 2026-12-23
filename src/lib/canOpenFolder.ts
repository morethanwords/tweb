/** `withinLimit` skips the limit lookup (`isFilterIdAvailable`); a lookup that fails means the folder is not opened. */
export default async function canOpenFolder(options: {
  withinLimit: boolean,
  isFilterIdAvailable: () => Promise<boolean>,
  onOverLimit: () => void,
  closeOthers: () => Promise<boolean>
}): Promise<boolean> {
  try {
    if(!options.withinLimit && !(await options.isFilterIdAvailable() ?? true)) {
      options.onOverLimit();
      return false;
    }

    return await options.closeOthers();
  } catch(err) {
    return false;
  }
}
