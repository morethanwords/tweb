import makeError from '@helpers/makeError';

// * an error the server answered with: its type and its code
export default function apiError(type: string, code = 400) {
  return Object.assign(makeError(type as ErrorType), {code});
}
