/*
 * A PDF opened in a browser tab of its own is the app's page with this in its address (`@components/pdfViewer/newTab`
 * opens it, `@components/pdfViewer/tab` is what it shows): that file alone, taken from the tab that opened it - no
 * session, no workers, nothing on the wire. No window of the app's, for the service worker either.
 */
export const PDF_TAB_PARAM = 'pdf';

/** The address is a PDF's tab of its own */
export function isPdfTabUrl(url: string) {
  return new URL(url).searchParams.has(PDF_TAB_PARAM);
}

const IS_PDF_TAB_PAGE = typeof(window) !== 'undefined' && isPdfTabUrl(location.href);
export default IS_PDF_TAB_PAGE;
