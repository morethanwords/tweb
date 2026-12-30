import {Document} from '@layer';
import {getQualityFilesEntries} from '@lib/hls/createHlsVideoSource';
import {snapQualityHeight} from '@lib/hls/snapQualityHeight';

export default function getQualityLevels(altDocs: Document.document[]) {
  const entries = getQualityFilesEntries(altDocs);
  const heights = Array.from(new Set(entries.map((entry) => snapQualityHeight(entry.w, entry.h))))
  .sort((a, b) => b - a);

  return heights.map((height) => {
    let chosen: (typeof entries)[number] | undefined;
    for(const entry of entries) {
      if(snapQualityHeight(entry.w, entry.h) !== height) continue;
      if(!chosen || entry.bandwidth < chosen.bandwidth) chosen = entry;
    }

    return chosen!;
  });
}

export function playsOverHls(levels: ReturnType<typeof getQualityLevels>) {
  return levels.length > 1;
}
