/**
 * Whether a folder of the chat list can be opened: it may be over the folder limit (`isFilterIdAvailable`, looked up
 * unless `withinLimit` - no list open yet, a real folder, or the start's own pick of the first folder, which is always
 * within the limit), and whatever is open in the left sidebar is closed first (`closeOthers`), the natural way. A check
 * that fails - a lookup of the limit that could not be made - is a folder that is not opened
 */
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
