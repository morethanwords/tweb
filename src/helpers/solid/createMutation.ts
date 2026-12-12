import noop from '@helpers/noop';
import {createMemo, createSignal} from 'solid-js';

export type MutationStatus = 'idle' | 'pending' | 'success' | 'error';

export interface MutationOptions<TData, TError, TVariables> {
  onMutate?: (variables: TVariables) => void | Promise<void>;
  onSuccess?: (data: TData, variables: TVariables) => void | Promise<void>;
  onError?: (error: TError, variables: TVariables) => void | Promise<void>;
  onSettled?: (
    data: TData | undefined,
    error: TError | undefined,
    variables: TVariables
  ) => void | Promise<void>;
}

export interface MutationResult<TData, TError, TVariables> {
  mutate: (variables: TVariables) => void;
  mutateAsync: (variables: TVariables) => Promise<TData>;
  reset: () => void;

  data: () => TData | undefined;
  error: () => TError | undefined;
  status: () => MutationStatus;
  isPending: () => boolean;
  isSuccess: () => boolean;
  isError: () => boolean;
  isIdle: () => boolean;
}


export function createMutation<TData, TError = Error, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options: MutationOptions<TData, TError, TVariables> = {}
): MutationResult<TData, TError, TVariables> {
  const [status, setStatus] = createSignal<MutationStatus>('idle');
  // Wrap in `() =>` setter form so SolidJS never treats a function-typed
  // TData as a signal updater.
  const [data, setData] = createSignal<TData | undefined>(undefined);
  const [error, setError] = createSignal<TError | undefined>(undefined);

  const isPending = createMemo(() => status() === 'pending');
  const isSuccess = createMemo(() => status() === 'success');
  const isError = createMemo(() => status() === 'error');
  const isIdle = createMemo(() => status() === 'idle');

  const reset = (): void => {
    setStatus('idle');
    setData(undefined);
    setError(undefined);
  };

  const mutateAsync = async(variables: TVariables): Promise<TData> => {
    setStatus('pending');
    setData(undefined);
    setError(undefined);

    try {
      await options.onMutate?.(variables);

      const result = await mutationFn(variables);

      setData(() => result); // `() =>` prevents functional-value pitfall
      setStatus('success');

      await options.onSuccess?.(result, variables);
      await options.onSettled?.(result, undefined, variables);

      return result;
    } catch(err) {
      const typedError = err as TError;

      setError(() => typedError);
      setStatus('error');

      await options.onError?.(typedError, variables);
      await options.onSettled?.(undefined, typedError, variables);

      throw err;
    }
  };

  const mutate = (variables: TVariables): void => {
    // Swallow the rejection — state already reflects it.
    mutateAsync(variables).catch(noop);
  };

  return {
    mutate,
    mutateAsync,
    reset,
    data,
    error,
    status,
    isPending,
    isSuccess,
    isError,
    isIdle
  };
}
