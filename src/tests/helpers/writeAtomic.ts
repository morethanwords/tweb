import {renameSync, writeFileSync} from 'fs';

export default function writeAtomic(path: string, data: string) {
  writeFileSync(path + '.tmp', data);
  renameSync(path + '.tmp', path);
}
