import {formatPhoneNumber} from '@helpers/formatPhoneNumber';

export default function formatUserPhone(phone: string) {
  return '+' + formatPhoneNumber(phone).formatted;
}

// * A phone someone shared (a contact, a vCard) may lack its country code: it is then grouped as
// * a number of the viewer's own country rather than read as a foreign one (#30681), and printed
// * without a '+'
export function formatSharedPhone(phone: string, defaultCountryCode?: string) {
  const {formatted, code} = formatPhoneNumber(phone, {defaultCountryCode});
  return (code ? '+' : '') + formatted;
}

export function makeContactPhoneFormatter(accountPhones: string[], defaultCountryCode?: string) {
  const getDigits = (value: string) => value.replace(/\D/g, '');
  const accountDigits = accountPhones.filter(Boolean).map(getDigits);
  // Numbers the server matched to the shared contact's account are international. Preserve a trunk zero for national formatting, as Desktop does.
  return (value: string) => accountDigits.includes(getDigits(value)) && !value.trimStart().startsWith('0') ?
    formatUserPhone(value) :
    formatSharedPhone(value, defaultCountryCode);
}
