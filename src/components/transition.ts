import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import whichChild from '@helpers/dom/whichChild';
import cancelEvent from '@helpers/dom/cancelEvent';
import ListenerSetter from '@helpers/listenerSetter';
import liteMode from '@helpers/liteMode';
import I18n from '@lib/langPack';

const USE_3D = true;

function makeTranslate(x: number, y: number) {
  if(I18n.getIsRTL()) {
    x = -x;
  }

  return USE_3D ? `translate3d(${x}px, ${y}px, 0)` : `translate(${x}px, ${y}px)`;
}

function makeTransitionFunction(options: TransitionFunction) {
  return options;
}

const slideNavigation = makeTransitionFunction({
  callback: (tabContent, prevTabContent, toRight) => {
    const width = prevTabContent.getBoundingClientRect().width;
    const elements = [tabContent, prevTabContent];
    if(toRight) elements.reverse();
    elements[0].style.filter = `brightness(80%)`;
    elements[0].style.transform = makeTranslate(-width * .25, 0);
    elements[1].style.transform = makeTranslate(width, 0);

    tabContent.classList.add('active');
    void tabContent.offsetWidth; // reflow

    tabContent.style.transform = '';
    tabContent.style.filter = '';

    return () => {
      prevTabContent.style.transform = prevTabContent.style.filter = '';
    };
  },
  animateFirst: false
});

const slideTabs = makeTransitionFunction({
  callback: (tabContent, prevTabContent, toRight) => {
    // Jolly Cobra's // Workaround for scrollable content flickering during animation.
    // const scrollableContainer = findUpClassName(tabContent, 'scrollable-y');
    // if(scrollableContainer && scrollableContainer.style.overflowY !== 'hidden') {
    //   // const scrollBarWidth = scrollableContainer.offsetWidth - scrollableContainer.clientWidth;
    //   scrollableContainer.style.overflowY = 'hidden';
    //   // scrollableContainer.style.paddingRight = `${scrollBarWidth}px`;
    //   // this.container.classList.add('sliding');
    // }

    // window.requestAnimationFrame(() => {
    const width = prevTabContent.getBoundingClientRect().width;
    /* tabContent.style.setProperty('--width', width + 'px');
      prevTabContent.style.setProperty('--width', width + 'px');

      tabContent.classList.add('active'); */
    // void tabContent.offsetWidth; // reflow
    const elements = [tabContent, prevTabContent];
    if(toRight) elements.reverse();
    elements[0].style.transform = makeTranslate(-width, 0);
    elements[1].style.transform = makeTranslate(width, 0);
    tabContent.classList.add('active');
    void tabContent.offsetWidth; // reflow

    tabContent.style.transform = '';
    // });

    return () => {
      prevTabContent.style.transform = '';

      // if(scrollableContainer) {
      //   // Jolly Cobra's // Workaround for scrollable content flickering during animation.
      //   if(isSafari) { // ! safari doesn't respect sticky header, so it flicks when overflow is changing
      //     scrollableContainer.style.display = 'none';
      //   }

      //   scrollableContainer.style.overflowY = '';

      //   if(isSafari) {
      //     void scrollableContainer.offsetLeft; // reflow
      //     scrollableContainer.style.display = '';
      //   }

      //   // scrollableContainer.style.paddingRight = '0';
      //   // this.container.classList.remove('sliding');
      // }
    };
  },
  animateFirst: false
});

const slidePremium = makeTransitionFunction({
  callback: (tabContent, prevTabContent, toRight) => {
    const width = prevTabContent.getBoundingClientRect().width;
    const elements = [tabContent, prevTabContent];
    const classes = ['slide-right', 'slide-left'];
    if(toRight) {
      elements.reverse();
      classes.reverse();
    }

    elements[0].style.transform = makeTranslate(-width, 0);
    elements[1].style.transform = makeTranslate(width, 0);
    tabContent.classList.add('active', classes[0]);
    prevTabContent.classList.add(classes[1]);
    void tabContent.offsetWidth; // reflow

    tabContent.style.transform = '';
    tabContent.classList.remove(classes[0]);

    return () => {
      prevTabContent.style.transform = '';
      prevTabContent.classList.remove(classes[1]);
    };
  },
  animateFirst: false
});

// const slideTopics = makeTransitionFunction({
//   callback: (tabContent, prevTabContent) => {
//     const rect = tabContent.getBoundingClientRect();
//     const offsetX = rect.width - 80;

//     tabContent.style.transform = `transformX(${offsetX}px)`;

//     tabContent.classList.add('active');
//     void tabContent.offsetWidth; // reflow

//     tabContent.style.transform = '';

//     return () => {};
//   },
//   animateFirst: true
// });

const transitions: {[type in TransitionSliderType]?: TransitionFunction} = {
  navigation: slideNavigation,
  premiumTabs: slidePremium,
  tabs: slideTabs
  // topics: slideTopics
};

type TransitionSliderType = 'tabs' | 'premiumTabs' | 'navigation' | 'zoom-fade' | 'slide-fade' | 'topics' | 'none' | 'fade' /*  | 'counter' */;

export type TransitionSliderOptions = {
  content: HTMLElement,
  type: TransitionSliderType,
  transitionTime: number,
  onTransitionStart?: (id: number) => void,
  onTransitionStartAfter?: (id: number) => void,
  onTransitionEnd?: (id: number) => void,
  isHeavy?: boolean,
  once?: boolean,
  withAnimationListener?: boolean,
  listenerSetter?: ListenerSetter,
  animateFirst?: boolean
};

type TransitionFunction = {
  callback: (tabContent: HTMLElement, prevTabContent: HTMLElement, toRight: boolean) => () => void,
  animateFirst: boolean
};

const TransitionSlider = (options: TransitionSliderOptions) => {
  let {
    content,
    type: t,
    transitionTime,
    onTransitionEnd,
    onTransitionStart,
    onTransitionStartAfter,
    isHeavy = true,
    once = false,
    withAnimationListener = true,
    listenerSetter,
    animateFirst = false
  } = options;
  const type = t;

  const {callback: animationFunction, animateFirst: _animateFirst} = transitions[type] || {};
  content.dataset.animation = type;

  if(_animateFirst !== undefined) {
    animateFirst = _animateFirst;
  }

  const onTransitionEndCallbacks: Map<HTMLElement, Function> = new Map();
  let animationDeferred: CancellablePromise<void>;
  // let animationStarted = 0;
  let from: HTMLElement = null;

  // what ends the switch in flight: the type's own movement is a transition when
  // it has a function, a keyframe animation otherwise, and so is the crossfade
  // that stands in for any of them at the reduced animation level
  let endEventName = animationFunction ? 'transitionend' : 'animationend';
  if(withAnimationListener) {
    const listenerNames: ('transitionend' | 'animationend')[] = animationFunction ? ['transitionend', 'animationend'] : ['animationend'];

    const onEndEvent = (e: TransitionEvent | AnimationEvent) => {
      // * the content's own end is not this slider's: the content is a screen of an
      // * outer one (the settings tab is a slider of its own), which waits for it
      if(e.type !== endEventName || e.target === content) {
        return;
      }

      cancelEvent(e);

      if((e.target as HTMLElement).parentElement !== content) {
        return;
      }

      // console.log('Transition: transitionend', /* content, */ e, selectTab.prevId, performance.now() - animationStarted);

      const callback = onTransitionEndCallbacks.get(e.target as HTMLElement);
      callback?.();

      if(e.target !== from) {
        return;
      }

      if(!animationDeferred && isHeavy) return;

      if(animationDeferred) {
        animationDeferred.resolve();
        animationDeferred = undefined;
      }

      onTransitionEnd?.(selectTab.prevId());

      content.classList.remove('animating', 'animating-fade', 'backwards', 'disable-hover');

      if(once) {
        listenerNames.forEach((listenerName) => {
          if(listenerSetter) listenerSetter.removeManual(content, listenerName, onEndEvent);
          else content.removeEventListener(listenerName, onEndEvent/* , {capture: false} */);
        });
        from = animationDeferred = undefined;
        onTransitionEndCallbacks.clear();
      }
    };

    // TODO: check for transition type (transform, etc) using by animationFunction
    listenerNames.forEach((listenerName) => {
      if(listenerSetter) listenerSetter.add(content)(listenerName, onEndEvent);
      else content.addEventListener(listenerName, onEndEvent/* , {passive: true, capture: false} */);
    });
  }

  // * `to` takes the place of what is shown at once, with no transition and none of the switch's callbacks
  function showInstantly(to: HTMLElement) {
    if(from) {
      if(from !== to) from.classList.remove('active', 'to', 'from');
    } else if(to) { // fix instant opening back from closed slider (e.g. instant closening and opening right sidebar)
      const callback = onTransitionEndCallbacks.get(to);
      callback?.();
    }

    if(to) {
      to.classList.remove('to', 'from');
      to.classList.add('active');
    }

    content.classList.remove('animating', 'animating-fade', 'backwards', 'disable-hover');

    from = to;
  }

  function selectTab(id: number | HTMLElement, animate = true, overrideFrom?: typeof from) {
    if(overrideFrom) {
      from = overrideFrom;
    }

    if(id instanceof HTMLElement) {
      id = whichChild(id);
    }

    const prevId = selectTab.prevId();
    if(id === prevId) return false;

    onTransitionStart?.(id);

    // console.log('selectTab id:', id);

    const to = content.children[id] as HTMLElement;

    const animationLevel = liteMode.getAnimationLevel();
    if(!animationLevel || (prevId === -1 && !animateFirst)) {
      animate = false;
    }

    if(!withAnimationListener) {
      const timeout = content.dataset.timeout;
      if(timeout !== undefined) {
        clearTimeout(+timeout);
      }

      delete content.dataset.timeout;
    }

    if(!animate) {
      showInstantly(to);
      onTransitionEnd?.(id);
      return;
    }

    if(!withAnimationListener) {
      content.dataset.timeout = '' + window.setTimeout(() => {
        to.classList.remove('to');
        from && from.classList.remove('from');
        content.classList.remove('animating', 'animating-fade', 'backwards', 'disable-hover');
        delete content.dataset.timeout;
      }, transitionTime);
    }

    if(from) {
      from.classList.remove('to');
      from.classList.add('from');
    }

    // with reduced animations whatever the type does - slide, push, zoom - the
    // screens crossfade instead (`.animating-fade` in _transition.scss)
    const fade = animationLevel === 1 && type !== 'none' && !!to;
    endEventName = fade || !animationFunction ? 'animationend' : 'transitionend';
    content.classList.add('animating'/* , 'disable-hover' */);
    content.classList.toggle('animating-fade', fade);
    const toRight = prevId < id;
    content.classList.toggle('backwards', !toRight);

    let onTransitionEndCallback: ReturnType<TransitionFunction['callback']>;
    if(!to) {
      // prevTabContent.classList.remove('active');
    } else {
      if(animationFunction && !fade) {
        onTransitionEndCallback = animationFunction(to, from, toRight);
      } else {
        to.classList.add('active');
      }

      onTransitionStartAfter?.(id);

      to.classList.remove('from');
      to.classList.add('to');
    }

    if(to) {
      const transitionTimeout = to.dataset.transitionTimeout;
      if(transitionTimeout) {
        clearTimeout(+transitionTimeout);
      }

      onTransitionEndCallbacks.set(to, () => {
        to.classList.remove('to');
        onTransitionEndCallbacks.delete(to);
      });
    }

    if(from/*  && false */) {
      let timeout: number;
      const _from = from;
      const callback = () => {
        clearTimeout(timeout);
        _from.classList.remove('active', 'from');

        onTransitionEndCallback?.();

        onTransitionEndCallbacks.delete(_from);
      };

      if(to) {
        timeout = window.setTimeout(callback, transitionTime + 100); // something happened to container
        onTransitionEndCallbacks.set(_from, callback);
      } else {
        timeout = window.setTimeout(callback, transitionTime + 100);
        onTransitionEndCallbacks.set(_from, () => {
          clearTimeout(timeout);
          onTransitionEndCallbacks.delete(_from);
        });
      }

      _from.dataset.transitionTimeout = '' + timeout;

      if(isHeavy) {
        if(!animationDeferred) {
          animationDeferred = deferredPromise<void>();
          // animationStarted = performance.now();
        }

        dispatchHeavyAnimationEvent(animationDeferred, transitionTime * 2);
      }
    }

    from = to;
  }

  // selectTab.prevId = -1;
  selectTab.prevId = () => from ? whichChild(from) : -1;
  selectTab.getFrom = () => from;
  selectTab.setFrom = (_from: HTMLElement) => from = _from;
  selectTab.showInstantly = showInstantly;

  return selectTab;
};

export default TransitionSlider;
