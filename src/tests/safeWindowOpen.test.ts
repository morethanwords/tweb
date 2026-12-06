import safeWindowOpen from '@helpers/dom/safeWindowOpen';

describe('safeWindowOpen', () => {
  let open: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    open = vi.spyOn(window, 'open').mockImplementation(() => null);
    delete (window as any).showMaskedAlert;
  });

  afterEach(() => {
    open.mockRestore();
    delete (window as any).showMaskedAlert;
  });

  test('opens an ordinary url untouched', () => {
    safeWindowOpen('https://example.com/path?a=1');

    expect(open).toHaveBeenCalledWith('https://example.com/path?a=1', '_blank', 'noreferrer');
  });

  test('makes a scheme-less url https', () => {
    safeWindowOpen('example.com/path');

    expect(open).toHaveBeenCalledWith('https://example.com/path', '_blank', 'noreferrer');
  });

  // the url reaches here off the wire — a keyboard button, a web app event — and window.open()
  // would run a javascript: payload on this origin
  test('does not open a javascript: url', () => {
    safeWindowOpen('javascript:alert(document.domain)');

    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).not.toMatch(/^javascript:/);
  });

  // a lookalike host, and a link on a PDF page, whose words were the file's, so even a plain host asks
  test.each([
    {what: 'a lookalike host', url: 'https://аррӏе.com', options: undefined, shown: 'https://xn--80ak6aa92e.com/'},
    {what: 'any url it is told is masked', url: 'https://example.com/path', options: {masked: true}, shown: 'https://example.com/path'}
  ])('confirms $what instead of opening it', ({url, options, shown}) => {
    const showMaskedAlert = vi.fn();
    (window as any).showMaskedAlert = showMaskedAlert;

    safeWindowOpen(url, options);

    expect(open).not.toHaveBeenCalled();
    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(showMaskedAlert.mock.calls[0][0].href).toBe(shown);
  });

  // the sandbox's PDF story, or a page before the app has registered the alert
  test('opens nothing it is told is masked while there is nothing to confirm it with', () => {
    safeWindowOpen('https://example.com/path', {masked: true});

    expect(open).not.toHaveBeenCalled();
  });
});
