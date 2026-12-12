import {createRoot, createSignal} from 'solid-js';

const [unreadOnly, setUnreadOnly] = createRoot(() => createSignal(false));

export default function useChatListUnreadOnly() {
  return [unreadOnly, setUnreadOnly] as const;
}
