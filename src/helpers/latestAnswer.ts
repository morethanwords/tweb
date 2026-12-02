import {getMiddleware} from '@helpers/middleware';

/**
 * A value the tab keeps of its account's, as the worker answers for it and as it reports it changed: an answer asked
 * for before a later report (or `invalidate`, an account switch) is older than what the tab has by then, and is dropped
 */
export default function latestAnswer<T>(apply: (value: T) => void) {
  // * cleaned by whatever comes later than the answers asked for so far
  const asked = getMiddleware();
  return {
    /** what the worker reported */
    report(value: T) {
      asked.clean();
      apply(value);
    },
    /** whatever was asked for so far is older than what comes next */
    invalidate() {
      asked.clean();
    },
    /** the answer to what was asked for just now, unless something newer comes first; rejects as it does */
    take(answer: Promise<T>) {
      const middleware = asked.get();
      return answer.then((value) => {
        if(middleware()) {
          apply(value);
        }
      });
    }
  };
}
