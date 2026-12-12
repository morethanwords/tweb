import Modes from '@config/modes';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';

const isRangeItem = (item: HTMLElement) => item.matches('input[type="range"]');

export function getEnabledMenuItems(menu: HTMLElement) {
  return Array.from(menu.querySelectorAll<HTMLElement>('.btn-menu-item'))
  .filter((item) => item.closest('.btn-menu') === menu)
  .flatMap((item) => {
    const input = item.querySelector<HTMLElement>('input[role="menuitemcheckbox"], input[role="menuitemradio"], input[type="range"]');
    if(input) return [input];
    // * a row of several actions (a zoom's smaller and bigger) offers each of them, and is no item itself
    const actions = item.hasAttribute('role') ? [] : Array.from(item.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    return actions.length ? actions : [item];
  })
  .filter((item) => {
    const role = item.getAttribute('role');
    if(!(isRangeItem(item) || role?.startsWith('menuitem') || role === 'option') ||
      item.matches(':disabled, [aria-disabled="true"]') || item.closest('[hidden], [inert], [aria-hidden="true"], .hide')) return false;
    const style = item.ownerDocument.defaultView.getComputedStyle(item);
    return style.visibility !== 'hidden' && style.display !== 'none';
  });
}

function getMenuSearchField(menu: HTMLElement) {
  const field = menu.querySelector<HTMLInputElement>('.btn-menu-item input:not([type]), .btn-menu-item input[type="text"], .btn-menu-item input[type="search"]');
  return field?.closest('.btn-menu') === menu ? field : undefined;
}

export function handleMenuKeyDown(event: KeyboardEvent, menu = event.currentTarget as HTMLElement) {
  if(!Modes.a11y || event.defaultPrevented || event.isComposing) return;
  const items = getEnabledMenuItems(menu);
  const current = event.target as HTMLElement;
  const index = items.indexOf(current);
  if(index === -1) {
    const keys = current === menu ? ['ArrowDown', 'ArrowUp', 'Home', 'End'] :
      getMenuSearchField(menu) === current ? ['ArrowDown', 'ArrowUp'] : [];
    if(items.length && keys.includes(event.key)) {
      event.preventDefault();
      items[event.key === 'ArrowUp' || event.key === 'End' ? items.length - 1 : 0].focus();
    }
    return;
  }
  // * a row's own action is pressed itself, the row a checkbox or radio is in as a whole
  const activate = (item: HTMLElement) => (item.matches('.btn-menu-item [role="menuitem"]') ? item : item.closest<HTMLElement>('.btn-menu-item')).click();

  if(isRangeItem(current) && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;

  if(event.key === 'Enter' || event.key === ' ') {
    if(current.getAttribute('aria-haspopup') === 'menu') return;
    event.preventDefault();
    if(!event.repeat) activate(current);
    return;
  }

  const radio = current as HTMLInputElement;
  const inlineKeys = getInlineArrowKeys();
  if(radio.type === 'radio' && (event.key === inlineKeys.previous || event.key === inlineKeys.next)) {
    const group = items.filter((item) => (item as HTMLInputElement).type === 'radio' &&
      (item as HTMLInputElement).name === radio.name);
    const next = group[(group.indexOf(current) + (event.key === inlineKeys.next ? 1 : group.length - 1)) % group.length];
    event.preventDefault();
    next.focus();
    activate(next);
    return;
  }

  let next: HTMLElement;
  switch(event.key) {
    case 'Home': next = items[0]; break;
    case 'End': next = items[items.length - 1]; break;
    case 'ArrowDown': next = items[(index + 1) % items.length]; break;
    case 'ArrowUp': next = (!index && getMenuSearchField(menu)) || items[(index + items.length - 1) % items.length]; break;
    default:
      if(event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      next = [...items.slice(index + 1), ...items.slice(0, index + 1)].find((item) =>
        (item.getAttribute('aria-label') || item.closest('.btn-menu-item').textContent).trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase())
      );
  }
  if(next) {
    event.preventDefault();
    next.focus();
  }
}
