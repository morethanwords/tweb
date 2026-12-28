import {describe, expect, test} from 'vitest';
import matchUrlProtocol, {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';

describe('normalizeUrlProtocol', () => {
  test.each([
    'https://t.me/durov',
    'http://example.com/',
    'tg://resolve?domain=durov',
    'tg:resolve?domain=durov',
    'mailto:durov@example.com',
    'data:text/plain,hi',
    'HTTPS://T.ME/durov'
  ])('leaves %s alone', (url) => {
    expect(normalizeUrlProtocol(url)).toBe(url);
  });

  test.each([
    'https://t.me:99999/durov',
    'https://[not-an-address]/x',
    'http://a b/'
  ])('leaves %s alone even though the parser rejects it', (url) => {
    expect(normalizeUrlProtocol(url)).toBe(url);
    expect(matchUrlProtocol(url)).toBeNull();
  });

  test.each([
    ['t.me/durov', 'https://t.me/durov'],
    ['example.com', 'https://example.com'],
    ['/k/#durov', 'https:///k/#durov'],
    ['//example.com/x', 'https:////example.com/x'],
    ['1password://open', 'https://1password://open'],
    ['example.com:8080', 'https://example.com:8080'],
    ['example.com:8080/a?b#c', 'https://example.com:8080/a?b#c'],
    ['javascript.example:1', 'https://javascript.example:1']
  ])('gives %s the https it was written without', (url, expected) => {
    expect(normalizeUrlProtocol(url)).toBe(expected);
  });

  test.each([
    'javascript:alert(document.domain)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'javascript:alert(1)',
    'java\nscript:alert(1)',
    'java\tscript:alert(1)',
    'javascript\r\n:alert(1)'
  ])('defuses %j into an https url', (url) => {
    const normalized = normalizeUrlProtocol(url);
    expect(normalized).toBe('https://' + url);
    expect(normalized.replace(/[\t\n\r]/g, '').trimStart().startsWith('javascript:')).toBe(false);
  });
});
