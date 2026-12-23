import type {TinyAsrCatalogEntry} from '@lib/dictation/tinyasr/catalog';

/** The speech models the server listed for layer 233 with version 6 on 2026-12-03 (messages.getTranscriptionModels). */

export const ARABIC = ['ar', 'ar-EG', 'ar-Levantine', 'ar-Gulf', 'ar-IQ', 'ar-MA', 'ar-DZ', 'ar-TN', 'ar-LY', 'ar-SD', 'ar-YE', 'ar-MR'];
export const UZBEK = ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'];
export const HINDI = ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'];

export const serverEntry = (documentId: string, languages: string[], bytes: number, version: number): TinyAsrCatalogEntry => ({
  documentId,
  languages,
  bytes,
  version
});

export const SERVER_LIST: TinyAsrCatalogEntry[] = [
  serverEntry('5197431034030894146', ['tinylid'], 3873157, 5),
  serverEntry('5456570613139286128', ['silero-vad'], 1945092, 1),
  serverEntry('5467792662604066006', ['en', 'ru', 'uk'], 33400924, 2),
  serverEntry('5197431034030894145', ['fr', 'de'], 32274593, 5),
  serverEntry('5456570613139286130', ['es', 'it', 'pt'], 32201827, 1),
  serverEntry('5226540286548684768', ['pl', 'cs', 'sk'], 31813790, 6),
  serverEntry('5195349688584287871', ARABIC, 31301696, 4),
  serverEntry('5202126180609736789', ['zh-Hans', 'zh-Hant'], 37248441, 6),
  serverEntry('5195349688584287865', ['id'], 31305909, 3),
  serverEntry('5197431034030894147', ['id', 'ms'], 31307751, 5),
  serverEntry('5188256567274809944', ['uz'], 32238677, 2),
  serverEntry('5474531461996523219', UZBEK, 34192850, 3),
  serverEntry('5456570613139286134', ['fa'], 30123498, 1),
  serverEntry('5456570613139286135', ['km'], 30127681, 1),
  serverEntry('5222144817017955959', ['tr', 'az'], 31313514, 4),
  serverEntry('5224288486734996282', HINDI, 31845599, 6)
];

export const NORDIC = ['nl', 'sv', 'no-Bokmal', 'no-Nynorsk', 'da', 'is', 'af'];
export const SOUTH_SLAVIC = ['bg', 'sr-Cyrl', 'sr-Latn', 'hr', 'bs', 'sl', 'mk'];

/** Version 9's additions to the list (grouping of the languages into packs as assumed from the server's order). */
export const SERVER_LIST_V9: TinyAsrCatalogEntry[] = [
  ...SERVER_LIST,
  serverEntry('5500000000000000001', NORDIC, 33000000, 9),
  serverEntry('5500000000000000002', SOUTH_SLAVIC, 33000000, 9),
  serverEntry('5500000000000000003', ['ko'], 31000000, 9),
  serverEntry('5500000000000000004', ['vi'], 31000000, 9),
  serverEntry('5500000000000000005', ['tinypar'], 3000000, 8)
];
