import {readdirSync, statSync} from 'fs';
import {join} from 'path';

export default function walkSources(dir: string, skip: string[] = [], names = /\.tsx?$/): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if(statSync(path).isDirectory()) return skip.includes(name) ? [] : walkSources(path, skip, names);
    return names.test(name) ? [path] : [];
  });
}
