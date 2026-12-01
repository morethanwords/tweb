import {renameSync, writeFileSync} from 'fs';

// * a file written whole or not at all, for a reader that may open it at any moment
export default function writeAtomic(path: string, data: string) {
  writeFileSync(path + '.tmp', data);
  renameSync(path + '.tmp', path);
}
