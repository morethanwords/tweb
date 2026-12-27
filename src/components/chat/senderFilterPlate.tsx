import type ChatTopbar from '@components/chat/topbar';
import type Chat from '@components/chat/chat';
import type ChatSenderFilter from '@components/chat/senderFilter';
import {Show} from 'solid-js';
import {I18nTsx} from '@helpers/solid/i18n';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import TopbarPlate, {createTopbarPlate} from '@components/chat/topbarPlate';

function SenderFilterPlateBody(props: {filter: ChatSenderFilter}) {
  const savedKey = () => props.filter.getSaved() === 'bots' ? 'SenderFilter.OnlyBots' : 'SenderFilter.OnlyPeople';

  return (
    <TopbarPlate.Body noRipple>
      <TopbarPlate.Content>
        <TopbarPlate.Title class="text-overflow-no-wrap">
          <I18nTsx key={props.filter.getValue() ? savedKey() : 'SenderFilter.Suspended'} />
        </TopbarPlate.Title>
        <Show when={props.filter.getValue()}>
          <TopbarPlate.Subtitle class="text-overflow-no-wrap">
            <I18nTsx key="SenderFilter.Hidden" args={[numberThousandSplitter(props.filter.getHiddenLength())]} />
          </TopbarPlate.Subtitle>
        </Show>
      </TopbarPlate.Content>
      <Show when={props.filter.isPaused()}>
        <TopbarPlate.ActionButton onClick={() => props.filter.keepLooking()}>
          <I18nTsx key="SenderFilter.KeepLooking" />
        </TopbarPlate.ActionButton>
      </Show>
      <Show
        when={props.filter.getValue()}
        fallback={(
          <>
            <TopbarPlate.ActionButton onClick={() => props.filter.resume()}>
              <I18nTsx key={savedKey()} />
            </TopbarPlate.ActionButton>
            <TopbarPlate.CloseButton onClick={() => props.filter.set(undefined)} />
          </>
        )}
      >
        <TopbarPlate.ActionButton onClick={() => props.filter.set(undefined)}>
          <I18nTsx key="SenderFilter.ShowAll" />
        </TopbarPlate.ActionButton>
      </Show>
    </TopbarPlate.Body>
  );
}

/** `ChatTopbar.updateSenderFilterPlate` shows it: with the opened chat's other plates, not as soon as its filter is known */
export default function createChatSenderFilterPlate(topbar: ChatTopbar, chat: Chat) {
  return createTopbarPlate({
    modifier: 'sender-filter',
    height: 52,
    onVisibilityChange: () => topbar.setFloating(),
    render: () => <SenderFilterPlateBody filter={chat.senderFilter} />
  });
}
