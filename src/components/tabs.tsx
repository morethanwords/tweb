import ButtonIcon from '@components/buttonIcon';
import {horizontalMenu} from '@components/horizontalMenu';
import ripple from '@components/ripple';
import Scrollable from '@components/scrollable2';
import ListenerSetter from '@helpers/listenerSetter';
import attachTabList from '@helpers/dom/tabList';
import Modes from '@config/modes';
import classNames from '@helpers/string/classNames';
import {Accessor, JSX, For, onCleanup, onMount, createContext, Ref, untrack} from 'solid-js';

const TabsContext = createContext<{
}>();

const Tabs = (props: {
  children: JSX.Element
}) => {
  return (
    <TabsContext.Provider value={{}}>
      {props.children}
    </TabsContext.Provider>
  );
};

Tabs.Menu = (props: {
  class?: string,
  id?: string,
  ref?: Ref<HTMLDivElement>,
  onClick?: (e: MouseEvent) => void,
  children?: JSX.Element
}) => {
  let menu!: HTMLDivElement;

  const element = (
    <div
      ref={(el) => {
        menu = el;
        (props.ref as (el: HTMLDivElement) => void)?.(el);
      }}
      class={classNames('menu-horizontal-div', props.class)}
      id={props.id}
      onClick={props.onClick}
      role="tablist"
    >
      {props.children}
    </div>
  );
  // Legacy callers also invoke Tabs.Menu directly, outside a Solid owner. In
  // that case onMount runs immediately, so create the referenced node first.
  onMount(() => onCleanup(attachTabList(menu)));
  return element;
};

Tabs.MenuTab = (props: {
  ref?: Ref<HTMLDivElement>,
  class?: string,
  ripple?: boolean,
  id?: string,
  controls?: string,
  children: JSX.Element
}) => {
  return (
    <div
      ref={(el) => {
        if(props.ripple) ripple(el);
        (props.ref as (el: HTMLDivElement) => void)?.(el);
      }}
      class={classNames('menu-horizontal-div-item', props.class)}
      role="tab"
      tabindex={Modes.a11y ? -1 : undefined}
      id={props.id}
      aria-controls={props.controls}
    >
      <i class="menu-horizontal-div-item-background" aria-hidden="true" />
      <div class="menu-horizontal-div-item-span">
        {props.children}
      </div>
    </div>
  );
};

Tabs.MenuShell = (props: {
  ref?: Ref<HTMLDivElement>,
  class?: string,
  classList?: JSX.HTMLAttributes<HTMLDivElement>['classList'],
  betweenSections?: boolean,
  children: JSX.Element
}) => {
  return (
    <div
      ref={props.ref}
      class={classNames(
        'menu-horizontal-scrollable',
        props.betweenSections && 'is-between-sections',
        props.class
      )}
      classList={props.classList}
    >
      {props.children}
    </div>
  );
};

Tabs.MenuIconTab = (props: {
  icon?: Icon,
  class?: string,
  tab?: number,
  label?: string,
  paddingRef?: (el: HTMLElement) => void
}) => {
  // ButtonIcon reads the first word of its argument as the icon, so the classes go on after
  const button = ButtonIcon(props.icon, {noRipple: true});
  // filtered, because classList.add throws on the empty token a stray double space leaves
  button.classList.add('menu-horizontal-div-item', ...(props.class?.split(' ').filter(Boolean) || []));

  if(props.label) {
    button.setAttribute('aria-label', props.label);
  }

  if(props.tab !== undefined) {
    button.dataset.tab = '' + props.tab;
  }

  if(props.paddingRef) {
    const padding = document.createElement('div');
    padding.classList.add('menu-horizontal-div-item-padding');
    button.append(padding);
    props.paddingRef(padding);
  }

  return button;
};

/** Takes the caller's scroller: the caller keeps appending tabs to it and destroys it. */
Tabs.MenuInner = (props: {scroll: HTMLElement}) => {
  props.scroll.classList.add('menu-horizontal-inner-scroll');

  return (
    <div class="menu-horizontal-inner">
      {props.scroll}
    </div>
  );
};

Tabs.MenuScrollable = (props: {
  ref?: Ref<HTMLDivElement>,
  scrollableProps?: Partial<Parameters<typeof Scrollable>[0]>,
  class?: string,
  children: JSX.Element
}) => {
  return (
    <Tabs.MenuShell ref={props.ref} class={props.class}>
      <Scrollable axis="x" {...(props.scrollableProps || {})}>
        {props.children}
      </Scrollable>
    </Tabs.MenuShell>
  );
};

Tabs.MenuGradient = (props: {
  color: 'surface' | 'background',
  smaller?: boolean,
  className?: string,
  ref?: Ref<HTMLDivElement>
}) => {
  return (
    <div
      ref={props.ref}
      class={classNames(
        'menu-horizontal-gradient-container',
        props.className && props.className + '-container'
      )}
    >
      <div
        class={classNames(
          'menu-horizontal-gradient',
          'menu-horizontal-gradient-color-' + props.color,
          props.smaller && 'menu-horizontal-gradient-smaller',
          props.className
        )}
      ></div>
    </div>
  );
};

Tabs.Content = (props: {
  class: string,
  ref?: Ref<HTMLDivElement>,
  children: JSX.Element,
  onClick?: (e: MouseEvent) => void
}) => {
  return (
    <div ref={props.ref} class={props.class}>
      {props.children}
    </div>
  );
};

Tabs.ContentTab = (props: {
  class: string,
  hide: boolean,
  id?: string,
  labelledBy?: string,
  children: JSX.Element
}) => {
  return (
    <div
      class={classNames(props.class, props.hide && 'hide')}
      role="tabpanel"
      id={props.id}
      aria-labelledby={props.labelledBy}
    >
      {props.children}
    </div>
  );
};

Tabs.Simple = (props: {
  tab: Accessor<number>,
  onChange: (index: number) => void,
  menu: JSX.Element[],
  content: JSX.Element[],
  class: string,
  contentWrapper?: (content: JSX.Element) => JSX.Element
}) => {
  const className = untrack(() => props.class);
  const wrapContent = untrack(() => props.contentWrapper);
  const idBase = `tabs-${className}-${(Math.random() * 0x7fffffff | 0).toString(36)}`;
  const tabId = (index: number) => `${idBase}-tab-${index}`;
  const panelId = (index: number) => `${idBase}-panel-${index}`;

  let tabs: HTMLDivElement, content: HTMLDivElement;

  const menuElement = (
    <Tabs.Menu ref={tabs} class={`${className}-tabs`}>
      <For each={props.menu}>{(item, index) => {
        return (
          <Tabs.MenuTab
            class={`${className}-tab`}
            id={tabId(index())}
            controls={panelId(index())}
          >{item}</Tabs.MenuTab>
        );
      }}</For>
    </Tabs.Menu>
  );

  const contentElement = (
    <Tabs.Content ref={content} class={classNames(`${className}-contents`)}>
      <For each={props.content}>{(item, index) => {
        return (
          <Tabs.ContentTab
            class={`${className}-content`}
            hide={index() !== props.tab()}
            id={panelId(index())}
            labelledBy={tabId(index())}
          >{item}</Tabs.ContentTab>
        );
      }}</For>
    </Tabs.Content>
  );

  const children = wrapContent ? [
    <Tabs.MenuShell betweenSections class={`${className}-tabs-shell`}>{menuElement}</Tabs.MenuShell>,
    wrapContent(contentElement)
  ] : [menuElement, contentElement];

  const ret = (
    <Tabs>
      {children}
    </Tabs>
  );

  const listenerSetter = new ListenerSetter();
  onCleanup(() => {
    listenerSetter.removeAll();
  });

  const selectTab = horizontalMenu(
    tabs,
    content,
    (tab) => {
      props.onChange(tab);
    },
    undefined,
    undefined,
    undefined,
    listenerSetter
  );
  selectTab(props.tab());

  return ret;
};

export default Tabs;
