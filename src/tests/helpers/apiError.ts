import makeError from '@helpers/makeError';

export default function apiError(type: string, code = 400) {
  return Object.assign(makeError(type as ErrorType), {code});
}
