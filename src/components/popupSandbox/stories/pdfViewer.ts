/*
 * The PDF viewer of the in-app browser, on a document made up here: three pages, a link out, a
 * link to the last page, a word to search for, a note marked by its icon, and a line of Japanese in
 * a font the file does not carry — that one has pdf.js ask for a character map, the way a real CJK
 * document does.
 */

import browserStyles from '@components/browser.module.scss';
import {getAccountSession} from '@lib/accounts/getCurrentAccount';
import {defineStories} from '../registry';

const SANDBOX_PDF_NAME = 'Sandbox.pdf';
const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

const escapeText = (text: string) => text.replace(/[\\()]/g, '\\$&');

// * (also what a file's row downloads in its spec, e2e/popupSandboxPdfViewer.spec.ts)
export function makeSandboxPdf(): Blob {
  const lines = (page: number) => [
    `BT /F1 24 Tf 56 770 Td (Sandbox document, page ${page}) Tj ET`,
    ...Array.from({length: 24}, (_, i) => {
      const words = i % 6 === 3 ? 'a needle hides in this line' : 'Plain words that fill the page';
      return `BT /F1 12 Tf 56 ${720 - i * 24} Td (${escapeText(`${i + 1}. ${words}`)}) Tj ET`;
    })
  ];

  const contents = [
    [
      ...lines(1),
      'BT /F1 14 Tf 0 0 1 rg 56 80 Td (telegram.org) Tj ET',
      'BT /F1 14 Tf 0 0 1 rg 300 80 Td (Go to page 3) Tj ET',
      'BT /F2 18 Tf 0 g 56 50 Td <65E5672C8A9E> Tj ET'
    ],
    lines(2),
    lines(3)
  ].map((ops) => ops.join('\n'));

  // object numbers: 1 catalog, 2 pages, 3-5 pages, 6 Helvetica, 7-9 the CJK font, 10-12 contents,
  // 13-14 the two links on page 1, 15 the note on it
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>';
  for(let i = 0; i < 3; ++i) {
    objects[3 + i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 6 0 R /F2 7 0 R >> >> /Contents ${10 + i} 0 R` +
      (i === 0 ? ' /Annots [13 0 R 14 0 R 15 0 R]' : '') + ' >>';
    objects[10 + i] = `<< /Length ${contents[i].length} >>\nstream\n${contents[i]}\nendstream`;
  }

  objects[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[7] = '<< /Type /Font /Subtype /Type0 /BaseFont /KozMinPro-Regular /Encoding /UniJIS-UCS2-H /DescendantFonts [8 0 R] >>';
  objects[8] = '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /KozMinPro-Regular ' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /FontDescriptor 9 0 R >>';
  objects[9] = '<< /Type /FontDescriptor /FontName /KozMinPro-Regular /Flags 6 /FontBBox [0 -141 1000 859] ' +
    '/ItalicAngle 0 /Ascent 859 /Descent -141 /CapHeight 742 /StemV 80 >>';
  objects[13] = '<< /Type /Annot /Subtype /Link /Rect [52 74 150 98] /Border [0 0 0] ' +
    '/A << /S /URI /URI (https://telegram.org/) >> >>';
  objects[14] = `<< /Type /Annot /Subtype /Link /Rect [296 74 400 98] /Border [0 0 0] /Dest [5 0 R /XYZ 0 ${PAGE_HEIGHT} null] >>`;
  objects[15] = '<< /Type /Annot /Subtype /Text /Rect [520 770 540 790] /Name /Note /Contents (A note on the page) >>';

  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [];
  for(let i = 1; i < objects.length; ++i) {
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for(let i = 1; i < objects.length; ++i) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], {type: 'application/pdf'});
}

defineStories('In-app browser', [{
  id: 'browser/pdf',
  title: 'PDF document',
  // a document opens in the in-app browser, not in a popup; the document itself is made up
  surface: `.${browserStyles.Browser}`,
  fixtureOnly: true,
  open: async() => {
    const [{openPdfInAppBrowser, closeInAppBrowser}, {default: openPdfInNewTab}] = await Promise.all([
      import('@components/browser'),
      import('@components/pdfViewer/newTab')
    ]);
    const blob = makeSandboxPdf();
    const loadFile = () => Promise.resolve(blob);
    const session = getAccountSession();
    await openPdfInAppBrowser({
      loadFile,
      fileName: SANDBOX_PDF_NAME,
      cacheKey: 'pdf-sandbox',
      onDownload: () => {},
      // * the app's page in a tab of its own, which takes the file from this one
      openInNewTab: () => openPdfInNewTab({loadFile, title: SANDBOX_PDF_NAME, fileName: SANDBOX_PDF_NAME, session}),
      session
    });
    return closeInAppBrowser;
  }
}]);

// The sandbox reloads on an edit anyway (watchForEdits). Accepting here keeps an edit of the browser or the viewer
// from climbing through the story to the app's root once the sandbox has been opened on the dev server.
if(import.meta.hot) import.meta.hot.accept();
