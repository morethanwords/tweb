import {Timezone} from '@layer';

export function findTimezone(timezones: Timezone[], id: string) {
  return id ? timezones?.find((timezone) => timezone.id === id) : undefined;
}

export function getTimezoneOffsetName(timezone: Timezone) {
  const utcOffset = timezone?.utc_offset || 0;
  if(!utcOffset) {
    return 'GMT';
  }

  const value = Math.abs(utcOffset) / 60;
  const hours = Math.floor(value / 60);
  const minutes = Math.floor(value % 60);
  const pad = (n: number) => (n < 10 ? '0' : '') + n;
  return `GMT${utcOffset < 0 ? '-' : '+'}${pad(hours)}:${pad(minutes)}`;
}

export function getTimezoneName(timezones: Timezone[], id: string, withOffset?: boolean): string {
  const timezone = findTimezone(timezones, id);
  if(timezone) {
    return withOffset ? `${timezone.name}, ${getTimezoneOffsetName(timezone)}` : timezone.name;
  }

  if(!id) {
    return '';
  }

  const name = id.replace(/\//g, ', ').replace(/_/g, ' ');
  if(!withOffset) {
    return name;
  }

  const offset = getBrowserTimezoneUtcOffset(id);
  return offset === undefined ? name : `${name}, ${getTimezoneOffsetName({_: 'timezone', id, name, utc_offset: offset})}`;
}

export function getBrowserTimezoneUtcOffset(id: string) {
  try {
    // `longOffset` renders as `GMT+03:00` / `GMT` — Intl is the only way to read
    // an arbitrary zone's current offset without a tz database of our own.
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: id,
      timeZoneName: 'longOffset'
    }).format(new Date());
    const match = formatted.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if(!match) {
      return formatted.includes('GMT') ? 0 : undefined;
    }

    const sign = match[1] === '-' ? -1 : 1;
    return sign * (+match[2] * 3600 + (+(match[3] || 0)) * 60);
  } catch{
    return undefined;
  }
}

export function getBrowserTimezoneId() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch{
    return undefined;
  }
}

export function getSystemTimezoneId(timezones: Timezone[]) {
  const browserId = getBrowserTimezoneId();
  if(!timezones?.length) {
    return browserId;
  }

  if(findTimezone(timezones, browserId)) {
    return browserId;
  }

  const utcOffset = browserId ?
    getBrowserTimezoneUtcOffset(browserId) :
    -new Date().getTimezoneOffset() * 60;
  const sameOffset = timezones.find((timezone) => timezone.utc_offset === utcOffset);
  return sameOffset?.id || timezones[0].id;
}
