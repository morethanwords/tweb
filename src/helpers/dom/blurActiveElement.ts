export default function blurActiveElement(doc: Document = document) {
  if((doc.activeElement as HTMLInputElement)?.blur) {
    (doc.activeElement as HTMLInputElement).blur();
    return true;
  }

  return false;
}
