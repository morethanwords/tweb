/**
 * Whether a sensitive mark closes the whole chat: only for an account that may not turn the filter off while the
 * server asks for its age. Any other one opens the chat with its media blurred, to be shown one by one
 */
export default function isSensitiveContentBlocked(canChange: boolean, needAgeVerification: boolean) {
  return !canChange && !!needAgeVerification;
}
