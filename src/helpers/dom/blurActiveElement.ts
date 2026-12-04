/** Takes the focus off what holds it in `doc`: the tab's, or a Document PiP window's the client has moved into */
export default function blurActiveElement(doc: Document = document) {
  if((doc.activeElement as HTMLInputElement)?.blur) {
    (doc.activeElement as HTMLInputElement).blur();
    return true;
  }

  return false;
}
