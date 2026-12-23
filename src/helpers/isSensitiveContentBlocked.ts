export default function isSensitiveContentBlocked(canChange: boolean, needAgeVerification: boolean) {
  return !canChange && !!needAgeVerification;
}
