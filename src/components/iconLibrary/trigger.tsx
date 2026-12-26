import {render} from 'solid-js/web';

import IconLibrary from '@components/iconLibrary/iconLibrary';
import {hotReopen} from '@helpers/hotModule';

export function showIconLibrary() {
  const div = document.createElement('div');
  document.body.append(div);
  const dispose = render(() => <IconLibrary />, div);

  const close = (window as any)['closeIcons'] = () => {
    forget?.();
    dispose();
    div.remove();
  };
  const forget = import.meta.hot && hotReopen(import.meta.hot, close, div);
}
