import {getEnvironment, setEnvironment} from '@environment/utils';
import type {Document} from '@layer';
import {createHlsVideoSource} from '@lib/hls/createHlsVideoSource';
import getQualityLevels, {playsOverHls} from '@lib/hls/getQualityLevels';
import {snapQualityHeight} from '@lib/hls/snapQualityHeight';

// TDLib VideosManager.cpp:109–115 matches the playlist name to the video ID.
function pair(id: string, playlist: string, w: number, h: number, size: number, video_codec = 'h264'): [Document.document, Document.document] {
  const base = {_: 'document' as const, access_hash: '1', file_reference: [], date: 0, dc_id: 2, pFlags: {}};
  const file_name = `mtproto:${id}`;
  return [{
    ...base, id, mime_type: 'video/mp4', size,
    attributes: [{_: 'documentAttributeVideo', pFlags: {}, w, h, duration: 12.5, video_codec}]
  }, {
    ...base, id: playlist, mime_type: 'application/x-mpegurl', size: 512,
    file_name, attributes: [{_: 'documentAttributeFilename', file_name}]
  }];
}

// All eight IDs round to the same JS number.
const [low, lowList] = pair('5330572490471112705', '5330572490471112791', 854, 480, 650_000);
const [medium, mediumList] = pair('5330572490471112708', '5330572490471112753', 1252, 704, 1_820_000);
const [compact, compactList] = pair('5330572490471112704', '5330572490471112780', 1308, 736, 1_100_000, 'av01');
const [high, highList] = pair('5330572490471112706', '5330572490471112724', 1920, 1080, 3_900_000);
const mixed = [highList, medium, low, compactList, high, lowList, compact, mediumList];

// RFC 8216 §4.3.4.2 binds each STREAM-INF to the next URI.
function streams(docs: Document.document[]) {
  const lines = createHlsVideoSource(docs)!.split(/\r?\n/);
  expect(lines.shift()).toBe('#EXTM3U');
  const entries = lines.flatMap((line, i) => {
    if(!line.startsWith('#EXT-X-STREAM-INF:')) return [];
    const resolution = line.match(/\bRESOLUTION=(\d+x\d+)/)?.[1];
    const bandwidth = Number(line.match(/\bBANDWIDTH=(\d+)/)?.[1]);
    return [{resolution, bandwidth, uri: lines[i + 1]}];
  });
  expect(lines.filter((line) => line && !line.startsWith('#'))).toEqual(entries.map(({uri}) => uri));
  return entries.sort((a, b) => a.bandwidth - b.bandwidth);
}

const previous = getEnvironment();
afterEach(() => {
  setEnvironment(previous);
});

// Android VideoPlayer.java:1061,1328 uses bits per second. The service worker fetches the playlist ID.
const stream480 = {resolution: '854x480', bandwidth: 416_000, uri: `hls_quality_file/${lowList.id}`};
const stream704 = {resolution: '1252x704', bandwidth: 1_164_800, uri: `hls_quality_file/${mediumList.id}`};
const stream736 = {resolution: '1308x736', bandwidth: 704_000, uri: `hls_quality_file/${compactList.id}`};
const stream1080 = {resolution: '1920x1080', bandwidth: 2_496_000, uri: `hls_quality_file/${highList.id}`};

test('pairs each video with its playlist in either document order', () => {
  setEnvironment({...previous, IS_AV1_SUPPORTED: true});
  for(const docs of [mixed, mixed.slice().reverse()]) {
    expect(streams(docs)).toEqual([stream480, stream736, stream704, stream1080]);
  }
});

test('excludes AV1 without decoder support, even when it is the only variant', () => {
  setEnvironment({...previous, IS_AV1_SUPPORTED: false});
  expect(streams(mixed)).toEqual([stream480, stream704, stream1080]);
  expect(createHlsVideoSource([compact, compactList])).toBeNull();
});

test('keeps both codecs at the same resolution with filenames only in TL attributes', () => {
  setEnvironment({...previous, IS_AV1_SUPPORTED: true});
  const [avc, avcList] = pair('101', '201', 1280, 720, 1_820_000);
  const [av1, av1List] = pair('102', '202', 1280, 720, 1_100_000, 'av01');
  delete avcList.file_name;
  delete av1List.file_name;
  expect(streams([av1List, avc, avcList, av1])).toEqual([
    {resolution: '1280x720', bandwidth: 704_000, uri: 'hls_quality_file/202'},
    {resolution: '1280x720', bandwidth: 1_164_800, uri: 'hls_quality_file/201'}
  ]);
});

// Android VideoPlayer.java:1176 groups 704 and 736 as 720p. Desktop data_document.cpp:592–610 keeps the smaller file.
test('offers one download per quality, highest first, and requires distinct qualities for HLS', () => {
  const levels = getQualityLevels(mixed);
  expect(levels.map(({id, w, h, url}) => [id, snapQualityHeight(w, h), url])).toEqual([
    [high.id, 1080, stream1080.uri],
    [compact.id, 720, stream736.uri],
    [low.id, 480, stream480.uri]
  ]);
  expect(playsOverHls(levels)).toBe(true);
  const single = getQualityLevels([medium, compactList, mediumList, compact]);
  expect(single.map(({id}) => id)).toEqual([compact.id]);
  expect(playsOverHls(single)).toBe(false);
});

test('portrait video keeps 720p and 1080p distinct for HLS playback', () => {
  const high = pair('3', '13', 1080, 1920, 3_900_000);
  const medium = pair('2', '12', 720, 1280, 1_820_000);
  expect(playsOverHls(getQualityLevels([...medium, ...high]))).toBe(true);
});
