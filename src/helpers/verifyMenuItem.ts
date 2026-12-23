/**
 * A `verify` that throws or rejects leaves out its own item only; a flow the tab has left still stops the menu.
 */
export default async function verifyMenuItem(item: {verify?: () => boolean | Promise<boolean>}) {
  if(!item?.verify) {
    return true;
  }

  try {
    return !!(await item.verify());
  } catch(err) {
    if((err as ApiError)?.type === 'MIDDLEWARE') {
      throw err;
    }

    return false;
  }
}
