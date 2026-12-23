import {describe, expect, test} from 'vitest';
import isSuspiciousUrl from '../helpers/string/isSuspiciousUrl';

describe('isSuspiciousUrl', () => {
  test('protocol-prefixed pure-Latin domain is not suspicious', () => {
    expect(isSuspiciousUrl('https://example.com')).toBe(false);
  });

  test('protocol-less pure-Latin domain is not suspicious', () => {
    expect(isSuspiciousUrl('example.com')).toBe(false);
  });

  test('protocol-less domain with digits/dashes is not suspicious', () => {
    expect(isSuspiciousUrl('my-site123.com')).toBe(false);
  });

  test('protocol-less single-script (all-Cyrillic incl. TLD) domain is not suspicious', () => {
    expect(isSuspiciousUrl('пример.рф')).toBe(false);
  });

  test('Latin+Cyrillic (confusable) domain is suspicious', () => {
    expect(isSuspiciousUrl('https://aррle.com')).toBe(true);
    expect(isSuspiciousUrl('aррle.com')).toBe(true);
  });

  test('truly unparseable input stays treated as suspicious', () => {
    expect(isSuspiciousUrl(':::')).toBe(true);
  });

  test('Cyrillic label with an Armenian look-alike is suspicious', () => {
    expect(isSuspiciousUrl('пօчта.рф')).toBe(true);
    expect(isSuspiciousUrl('https://пօчта.рф/tracking')).toBe(true);
  });

  test('pure-Armenian domain under an Armenian TLD is not suspicious', () => {
    expect(isSuspiciousUrl('օրինակ.հայ')).toBe(false);
  });

  test('Cyrillic label with a Greek look-alike is suspicious', () => {
    expect(isSuspiciousUrl('пοчта.рф')).toBe(true);
  });

  test('Japanese domain under a Latin TLD is not suspicious', () => {
    expect(isSuspiciousUrl('例え.jp')).toBe(false);
    expect(isSuspiciousUrl('ゲーム.jp')).toBe(false);
  });

  test('Korean/Arabic/Hebrew domains under a Latin TLD are not suspicious', () => {
    expect(isSuspiciousUrl('한국.com')).toBe(false);
    expect(isSuspiciousUrl('بيت.com')).toBe(false);
    expect(isSuspiciousUrl('עברית.com')).toBe(false);
  });

  test('Latin subdomain of a Cyrillic domain is not suspicious', () => {
    expect(isSuspiciousUrl('www.почта.рф')).toBe(false);
  });

  test('whole-script Cyrillic homograph under a Latin TLD is suspicious', () => {
    expect(isSuspiciousUrl('аррӏе.com')).toBe(true);
  });

  test('label in a script no registry allows is suspicious', () => {
    expect(isSuspiciousUrl('ᏚᎢᎬᎪᎷ.com')).toBe(true);
  });

  test('accented Latin and IP hostnames are not suspicious', () => {
    expect(isSuspiciousUrl('bücher.de')).toBe(false);
    expect(isSuspiciousUrl('http://192.168.0.1:8080')).toBe(false);
  });

  test('a host-shaped login is suspicious', () => {
    expect(isSuspiciousUrl('https://почта.рф@evil.com')).toBe(true);
    expect(isSuspiciousUrl('https://example.com:443@evil.com')).toBe(true);
    expect(isSuspiciousUrl('https://example.com/@durov')).toBe(false);
  });

  test('already-punycoded hostname is decoded before checking', () => {
    expect(isSuspiciousUrl('https://xn--80ak6aa92e.com')).toBe(true);
    expect(isSuspiciousUrl('https://xn--e1afmkfd.xn--p1ai')).toBe(false);
  });
});
