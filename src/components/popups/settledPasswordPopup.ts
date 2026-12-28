import {InputCheckPasswordSRP} from '@layer';
import {passwordPopup} from '@components/popups/password';

type Options<Result> = Omit<Parameters<typeof passwordPopup<Result>>[0], 'callback' | 'retryWithoutPassword'> & {
  callback: (password: InputCheckPasswordSRP) => Promise<Result>
};

/**
 * The password popup for a request the server carries out all the same once sent: closed meanwhile, it still ends with
 * how the request went (tdesktop). Rejects with nothing when it was closed with nothing done
 */
export default async function settledPasswordPopup<Result>(options: Options<Result>): Promise<Result> {
  let sent: Promise<Result> | undefined, closed = false;
  try {
    return await passwordPopup<Result>({
      ...options,
      callback: async(password: InputCheckPasswordSRP) => {
        // closed while the password was being hashed: nothing has been sent yet
        if(closed) throw undefined;
        try {
          return await (sent = options.callback(password));
        } catch(err) {
          // the popup itself has shown this one
          if(!closed) sent = undefined;
          throw err;
        }
      },
      onClose: () => closed = true,
      shakeOnWrongPassword: true,
      rejectOtherErrors: true
    });
  } catch(err) {
    if(err || !sent) throw err;
  }

  return sent.catch((err: ApiError) => {
    throw err?.type === 'PASSWORD_HASH_INVALID' ? undefined : err;
  });
}
