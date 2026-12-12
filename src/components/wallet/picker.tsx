/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createEffect, getOwner, JSX, onCleanup, runWithOwner} from 'solid-js';
import {insert} from 'solid-js/web';
import AppSelectPeers from '@components/appSelectPeers';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {getMiddleware} from '@helpers/middleware';
import rootScope from '@lib/rootScope';
import {useWallet} from '@components/wallet/context';
import styles from '@components/wallet/wallet.module.scss';

export type WalletPickerOptions = Omit<
  ConstructorParameters<typeof AppSelectPeers>[0],
  'appendTo' | 'managers' | 'middleware' | 'multiSelect' | 'onFirstRender' | 'noInstantLoad'
>;

export function setWalletPickerQuery(selector: AppSelectPeers, query: string) {
  const inputSearch = selector.inputSearch;
  if(!inputSearch) return;
  inputSearch.value = query;
  inputSearch.onChange?.(query);
  if(!IS_TOUCH_SUPPORTED) inputSearch.input.focus({preventScroll: true});
}

export default function WalletPicker(props: {
  options: WalletPickerOptions | Promise<WalletPickerOptions>,
  ref?: (selector: AppSelectPeers) => void,
  onSearch?: (query: string) => void,
  aboveList?: JSX.Element,
  listHidden?: Accessor<boolean>
}) {
  const wallet = useWallet();
  const middlewareHelper = getMiddleware();
  let selector: AppSelectPeers;
  let firstRender: () => void;
  wallet.router.holdEntrance(new Promise<void>((resolve) => firstRender = resolve));

  const container = document.createElement('div');
  container.classList.add(styles.picker, 'selector-picker');

  const owner = getOwner();
  Promise.resolve(props.options).then((options) => runWithOwner(owner, () => {
    const middleware = middlewareHelper.get();
    if(!middleware()) return;
    selector = new AppSelectPeers({
      avatarSize: 'abitbigger',
      noPlaceholder: true,
      rippleEnabled: false,
      ...options,
      appendTo: container,
      managers: rootScope.managers,
      middleware,
      multiSelect: 'disabled',
      noInstantLoad: true,
      onFirstRender: () => {
        firstRender();
        selector.checkForTriggers();
        if(!IS_TOUCH_SUPPORTED) selector.inputSearch?.input.focus({preventScroll: true});
      }
    });
    props.ref?.(selector);

    selector.onSearchChange = (query) => props.onSearch?.(query);
    if(props.aboveList) {
      const mount = document.createElement('div');
      insert(mount, () => props.aboveList);
      selector.heightContainer.before(mount);
    }

    createEffect(() => selector.heightContainer.classList.toggle('hide', !!props.listHidden?.()));
    selector.loadFirst();
  }), firstRender);

  onCleanup(() => {
    selector?.destroy();
    middlewareHelper.destroy();
  });

  return container;
}
