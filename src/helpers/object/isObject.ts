export default function isObject<T extends Record<any, any>>(object: any): object is T {
  return typeof(object) === 'object' && object !== null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value) && !Array.isArray(value);
}
