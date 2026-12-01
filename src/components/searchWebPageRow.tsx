import {JSX} from 'solid-js';
import RowTsx from '@components/rowTsx';
import type {Middleware} from '@helpers/middleware';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import setBlankToAnchor from '@richTextProcessor/setBlankToAnchor';

type SearchWebPageRowLink = {
  href: string,
  onClick?: string,
  /** Asks before it opens (the alert of a masked link) */
  masked?: boolean,
  targetBlank?: boolean
};

type SearchWebPageRowProps = {
  title: JSX.Element,
  titleRight: JSX.Element,
  subtitle: JSX.Element,
  media: HTMLElement,
  link?: SearchWebPageRowLink
};

function SearchWebPageRow(props: SearchWebPageRowProps) {
  const setRef = (element: HTMLElement) => {
    if(!props.link) return;

    const anchor = element as HTMLAnchorElement;
    anchor.href = props.link.href;
    if(props.link.onClick) {
      anchor.setAttribute('onclick', props.link.onClick);
    }

    if(props.link.masked) {
      // * the middle click's guard reads it too
      anchor.dataset.callback = 'showMaskedAlert';
      // * a press on a link nested in the row (the address, one in the description) is that link's own
      anchor.addEventListener('click', (e) => {
        if(!e.defaultPrevented && (e.target as Element).closest('a') === anchor) {
          (window as any).showMaskedAlert?.(anchor, e);
        }
      });
    }

    if(props.link.targetBlank) {
      setBlankToAnchor(anchor);
    }
  };

  return (
    <RowTsx
      ref={setRef}
      as={props.link ? 'a' : undefined}
      clickable
      havePadding
      noRipple
    >
      <RowTsx.Title titleRight={props.titleRight}>{props.title}</RowTsx.Title>
      <RowTsx.Subtitle>{props.subtitle}</RowTsx.Subtitle>
      <RowTsx.Media element={props.media} size="big" />
    </RowTsx>
  );
}

export function renderSearchWebPageRow(
  props: SearchWebPageRowProps & {middleware: Middleware}
) {
  return wrapSolidComponent(() => (
    <SearchWebPageRow
      title={props.title}
      titleRight={props.titleRight}
      subtitle={props.subtitle}
      media={props.media}
      link={props.link}
    />
  ), props.middleware);
}
