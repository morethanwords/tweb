import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FONTS_DIR = path.resolve(import.meta.dirname, '../../public/assets/fonts');
// * Roboto Regular as the app ships it (src/scss/fonts/_roboto.scss): Latin, Latin Extended, Cyrillic
const REGULAR = ['KFOmCnqEu92Fr1Mu4mxKKTU1Kg.woff2', 'KFOmCnqEu92Fr1Mu7GxKKTU1Kvnz.woff2', 'KFOmCnqEu92Fr1Mu5mxKKTU1Kvnz.woff2'];

// * the WOFF2 table directory names these by index
const KNOWN_TAGS = ('cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT EBLC gasp hdmx kern LTSH PCLT ' +
  'VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx ' +
  'fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill').split(' ');

function readBase128(buffer, at) {
  let value = 0;
  for(let i = 0; i < 5; ++i) {
    const byte = buffer[at.offset++];
    value = value * 128 + (byte & 0x7f);
    if(!(byte & 0x80)) break;
  }

  return value;
}

function readTables(file) {
  const buffer = fs.readFileSync(file);
  if(buffer.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error(`${file} is not a WOFF2 font`);
  }

  const numTables = buffer.readUInt16BE(12);
  const at = {offset: 48};
  const directory = [];
  for(let i = 0; i < numTables; ++i) {
    const flags = buffer[at.offset++];
    let tag = KNOWN_TAGS[flags & 0x3f];
    if((flags & 0x3f) === 0x3f) {
      tag = buffer.toString('latin1', at.offset, at.offset + 4);
      at.offset += 4;
    }

    const version = flags >> 6;
    const origLength = readBase128(buffer, at);
    // * glyf and loca are transformed at version 0, every other table at any version but 0
    const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    const length = transformed ? readBase128(buffer, at) : origLength;
    directory.push({tag, transformed, length});
  }

  const data = zlib.brotliDecompressSync(buffer.subarray(at.offset, at.offset + buffer.readUInt32BE(20)));
  const tables = {};
  let offset = 0;
  for(const {tag, transformed, length} of directory) {
    tables[tag] = {transformed, data: data.subarray(offset, offset + length)};
    offset += length;
  }

  return tables;
}

function readCmap(cmap) {
  const map = new Map();
  const numSubtables = cmap.readUInt16BE(2);
  let best;
  for(let i = 0; i < numSubtables; ++i) {
    const platform = cmap.readUInt16BE(4 + i * 8), encoding = cmap.readUInt16BE(6 + i * 8);
    const offset = cmap.readUInt32BE(8 + i * 8);
    const format = cmap.readUInt16BE(offset);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if(unicode && (format === 12 || (format === 4 && best?.format !== 12))) best = {format, offset};
  }

  if(!best) throw new Error('no Unicode cmap');
  const {format, offset} = best;
  if(format === 12) {
    const groups = cmap.readUInt32BE(offset + 12);
    for(let i = 0; i < groups; ++i) {
      const start = cmap.readUInt32BE(offset + 16 + i * 12), end = cmap.readUInt32BE(offset + 20 + i * 12);
      const glyph = cmap.readUInt32BE(offset + 24 + i * 12);
      for(let code = start; code <= end; ++code) map.set(code, glyph + code - start);
    }

    return map;
  }

  const segments = cmap.readUInt16BE(offset + 6) / 2;
  const ends = offset + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
  for(let i = 0; i < segments; ++i) {
    const start = cmap.readUInt16BE(starts + i * 2), end = cmap.readUInt16BE(ends + i * 2);
    const delta = cmap.readUInt16BE(deltas + i * 2), range = cmap.readUInt16BE(ranges + i * 2);
    for(let code = start; code <= end && code !== 0xffff; ++code) {
      let glyph = code;
      if(range) {
        glyph = cmap.readUInt16BE(ranges + i * 2 + range + (code - start) * 2);
        if(!glyph) continue;
      }

      map.set(code, (glyph + delta) & 0xffff);
    }
  }

  return map;
}

function readCoverage(table, offset) {
  const glyphs = [];
  const count = table.readUInt16BE(offset + 2);
  if(table.readUInt16BE(offset) === 1) {
    for(let i = 0; i < count; ++i) glyphs.push(table.readUInt16BE(offset + 4 + i * 2));
  } else {
    for(let i = 0; i < count; ++i) {
      const start = table.readUInt16BE(offset + 4 + i * 6), end = table.readUInt16BE(offset + 6 + i * 6);
      for(let glyph = start; glyph <= end; ++glyph) glyphs.push(glyph);
    }
  }

  return glyphs;
}

/** The standard ligatures (`liga`) as glyph sequences: `[[first, ...rest], ligature]`. */
function readLigatures(gsub) {
  const out = [];
  if(!gsub) return out;
  const features = gsub.readUInt16BE(6), lookups = gsub.readUInt16BE(8);
  const lookupIndexes = new Set();
  for(let i = 0, count = gsub.readUInt16BE(features); i < count; ++i) {
    if(gsub.toString('latin1', features + 2 + i * 6, features + 6 + i * 6) !== 'liga') continue;
    const feature = features + gsub.readUInt16BE(features + 6 + i * 6);
    for(let j = 0, n = gsub.readUInt16BE(feature + 2); j < n; ++j) lookupIndexes.add(gsub.readUInt16BE(feature + 4 + j * 2));
  }

  for(const index of lookupIndexes) {
    const lookup = lookups + gsub.readUInt16BE(lookups + 2 + index * 2);
    const type = gsub.readUInt16BE(lookup);
    for(let i = 0, count = gsub.readUInt16BE(lookup + 4); i < count; ++i) {
      let subtable = lookup + gsub.readUInt16BE(lookup + 6 + i * 2), subtype = type;
      // * an extension lookup points at the real subtable with a 32-bit offset
      if(subtype === 7) {
        subtype = gsub.readUInt16BE(subtable + 2);
        subtable += gsub.readUInt32BE(subtable + 4);
      }

      if(subtype !== 4) continue;
      const firsts = readCoverage(gsub, subtable + gsub.readUInt16BE(subtable + 2));
      firsts.forEach((first, k) => {
        const set = subtable + gsub.readUInt16BE(subtable + 6 + k * 2);
        for(let l = 0, n = gsub.readUInt16BE(set); l < n; ++l) {
          const ligature = set + gsub.readUInt16BE(set + 2 + l * 2);
          const components = gsub.readUInt16BE(ligature + 2);
          const rest = [];
          for(let c = 1; c < components; ++c) rest.push(gsub.readUInt16BE(ligature + 2 + c * 2));
          out.push([[first, ...rest], gsub.readUInt16BE(ligature)]);
        }
      });
    }
  }

  return out;
}

/** One WOFF2 file: code point → advance width in em, and each standard ligature's text → its advance. */
function readFace(file) {
  const tables = readTables(file);
  const unitsPerEm = tables.head.data.readUInt16BE(18);
  const numHMetrics = tables.hhea.data.readUInt16BE(34);
  const hmtx = tables.hmtx;
  // * a transformed hmtx is a flags byte, then the advances alone; an untransformed one pairs each with a bearing
  const advanceOf = hmtx.transformed ?
    (glyph) => hmtx.data.readUInt16BE(1 + Math.min(glyph, numHMetrics - 1) * 2) / unitsPerEm :
    (glyph) => hmtx.data.readUInt16BE(Math.min(glyph, numHMetrics - 1) * 4) / unitsPerEm;
  const advances = new Map(), codeOf = new Map();
  for(const [code, glyph] of readCmap(tables.cmap.data)) {
    if(!glyph) continue;
    advances.set(code, advanceOf(glyph));
    if(!codeOf.has(glyph)) codeOf.set(glyph, code);
  }

  const ligatures = new Map();
  for(const [glyphs, ligature] of readLigatures(tables.GSUB?.data)) {
    if(glyphs.every((glyph) => codeOf.has(glyph))) {
      ligatures.set(String.fromCodePoint(...glyphs.map((glyph) => codeOf.get(glyph))), advanceOf(ligature));
    }
  }

  return {advances, ligatures};
}

function loadFace(files) {
  const face = {advances: new Map(), ligatures: new Map()};
  for(const file of files) {
    const {advances, ligatures} = readFace(path.join(FONTS_DIR, file));
    for(const [code, advance] of advances) {
      if(!face.advances.has(code)) face.advances.set(code, advance);
    }

    for(const [text, advance] of ligatures) {
      if(!face.ligatures.has(text)) face.ligatures.set(text, advance);
    }
  }

  return face;
}

let regular;

/** Roboto Regular, the font a width budget is counted in: `advances` (code point → em) and `ligatures` (text → em). */
export const robotoRegular = () => regular ??= loadFace(REGULAR);
