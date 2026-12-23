import {JSX} from 'solid-js';
import {render} from 'solid-js/web';
import {onTestFinished} from 'vitest';
import MediaEditorContext from '@components/mediaEditor/context';

/**
 * Renders a part of the media editor inside its context - `value` holds only what that part reads - into a root put in
 * the document. When the test ends it is taken down, with whatever else the test put in the document
 */
export default function mountInMediaEditor(value: object, child: () => JSX.Element) {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => (
    <MediaEditorContext.Provider value={value as any}>
      {child()}
    </MediaEditorContext.Provider>
  ), root);
  onTestFinished(() => {
    dispose();
    document.body.textContent = '';
  });

  return root;
}
