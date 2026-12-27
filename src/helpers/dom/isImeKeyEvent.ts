/**
 * A key an input method has taken: while it composes, and in WebKit also the key that confirms a candidate,
 * which comes after the composition has ended (isComposing false) and carries the code 229
 */
export default function isImeKeyEvent(e: KeyboardEvent) {
  return e.isComposing || e.keyCode === 229;
}
