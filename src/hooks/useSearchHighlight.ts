import {Accessor, createEffect, onCleanup} from 'solid-js';
import highlightText from '@helpers/dom/textHighlight';

/**
 * Paints what a search for `query` finds in the container's text, the way the chats' search does, as it changes — the
 * container's too, where it is one drawn later (an accessor)
 */
export default function useSearchHighlight(container: HTMLElement | Accessor<HTMLElement | undefined>, query: Accessor<string>) {
  createEffect(() => {
    const element = typeof(container) === 'function' ? container() : container;
    const trimmed = query()?.trim();
    if(!element || !trimmed) return;

    const highlight = highlightText({container: element, match: {type: 'search', query: trimmed}});
    onCleanup(() => highlight.dispose());
  });
}
