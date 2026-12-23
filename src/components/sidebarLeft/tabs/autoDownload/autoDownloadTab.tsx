import {Component, onMount} from 'solid-js';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';

const autoDownloadTab = (build: (tab: SliderSuperTabEventable) => void): Component => {
  return () => {
    const [tab] = useSuperTab();

    onMount(() => {
      build(tab as SliderSuperTabEventable);
    });

    return null;
  };
};

export default autoDownloadTab;
