/**
 * Whether the user has just pressed something, for what a frame may ask for only then: code of its own could ask at any
 * moment. Looked up in the window the frame is in, a PiP window while the client is there
 */
export default function isPressedInFrame(frame: HTMLElement | undefined) {
  return (frame?.ownerDocument.defaultView ?? window).navigator.userActivation?.isActive !== false;
}
