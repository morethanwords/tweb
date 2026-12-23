/* A CSS animation of each bar's scale, run by the compositor: drawn into a canvas by a script, the icon made the page produce a frame every 16 ms (restyling whatever else animated) for as long as a voice chat went on anywhere in the list. */
export default function groupCallActiveIcon() {
  const element = document.createElement('div');
  for(let i = 0; i < 3; ++i) {
    const bar = document.createElement('span');
    bar.classList.add('dialog-group-call-icon-bar');
    element.append(bar);
  }

  return {element};
}
