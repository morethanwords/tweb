import {DEBUG} from '@config/debug';

// Hot path: MIDDLEWARE / CANCELED errors are made by the thousand and nobody reads their `.stack`, and capturing one
// (`new Error()` walks the stack; formatting it is costlier still) is not free. So outside debug there is no stack,
// and inside debug the frames are captured eagerly but formatted lazily, on the first read of `.stack`.
export default function makeError(type: ErrorType, message?: string): ApiError {
  const error = {type} as ApiError;
  if(message) {
    error.message = message;
  }

  if(DEBUG) {
    const realError = new Error();
    Object.defineProperty(error, 'stack', {
      configurable: true,
      enumerable: true,
      get() {
        const stack = realError.stack;
        Object.defineProperty(error, 'stack', {value: stack, writable: true, configurable: true, enumerable: true});
        return stack;
      }
    });
  }

  return error;
}
