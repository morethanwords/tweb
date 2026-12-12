import {Component, onMount} from 'solid-js';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';

const privacyTab = (containerClass: string, build: (tab: SliderSuperTabEventable) => void): Component => {
  return () => {
    const [tab] = useSuperTab();

    onMount(() => {
      tab.container.classList.add('privacy-tab', containerClass);
      build(tab as SliderSuperTabEventable);
    });

    return null;
  };
};

export default privacyTab;
