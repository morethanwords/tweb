import {createEffect, createMemo, createSignal, For, on, Show} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import {I18nTsx} from '@helpers/solid/i18n';
import {Message, MessageMedia, TodoCompletion} from '@layer'
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';

import styles from '@components/chat/bubbles/checklist.module.scss';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Modes from '@config/modes';
import cancelEvent from '@helpers/dom/cancelEvent';
import rootScope from '@lib/rootScope';
import Chat from '@components/chat/chat';
import {isHistoryMessage} from '@components/chat/chatType';
import {AvatarNewTsx} from '@components/avatarNew';
import classNames from '@helpers/string/classNames';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {IconTsx} from '@components/iconTsx';
import {wrapEmojiTextWithEntities} from '@lib/richTextProcessor/wrapEmojiText';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {ConfettiContainer, ConfettiRef} from '@components/confetti';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export function ChecklistBubble(props: {
  out: boolean
  message: Message.message & {media: MessageMedia.messageMediaToDo}
  chat: Chat
  richTextOptions: Parameters<typeof wrapRichText>[1]
}) {
  const [checklist, setChecklist] = createStore(props.message.media);

  createEffect(on(() => props.message.media, (value) => {
    setChecklist(reconcile(value));
  }))

  let confetti!: ConfettiRef;

  const completionsById = createMemo(() => {
    const results: Record<number, TodoCompletion> = {};
    for(const item of checklist.completions ?? []) {
      results[item.id] = item;
    }
    return results;
  })

  const isFullyCompleted = createMemo(() => {
    return checklist.todo.list.every((item) => completionsById()[item.id]);
  })

  createEffect(on(isFullyCompleted, (value, prev) => {
    if(value && !prev) {
      confetti.create({
        mode: 'poppers',
        size: 4,
        speedScale: 0.6,
        count: 50
      });
    }
  }, {defer: true}))

  const isGroupChecklist = () => !!checklist.todo.pFlags.others_can_complete;
  const isInHistory = isHistoryMessage(props.chat.type, props.message);
  const isReadonly = () => !isInHistory || !!props.message.fwd_from || !props.out && !isGroupChecklist();

  async function handleClick(id: number) {
    if(!isInHistory) return;
    const managers = bindManagersToSession(rootScope.managers);
    if(props.message.fwd_from) {
      toastNew({
        langPackKey: 'ChecklistReadonlyForwarded'
      })
      return
    }

    if(isReadonly()) {
      toastNew({
        langPackKey: 'ChecklistReadonlyPersonal',
        langPackArguments: [
          await wrapPeerTitle({peerId: props.message.fromId})
        ]
      })
      return;
    }

    if(!rootScope.premium) {
      hotReloadGuard.showPremiumPopup({feature: 'todo'});
      return;
    }

    const mid = props.message.mid;
    if(mid === undefined) {
      return;
    }

    const wasCompleted = completionsById()[id];

    managers.appMessagesManager.updateTodo({
      peerId: props.message.peerId!,
      mid,
      taskId: id,
      action: wasCompleted ? 'uncomplete' : 'complete'
    })
  }

  return (
    <div class={styles.wrap}>
      <ConfettiContainer ref={confetti} class={styles.confetti} />
      <div class={styles.title} dir="auto">
        {wrapEmojiTextWithEntities(checklist.todo.title)}
      </div>
      <I18nTsx
        key={isGroupChecklist() ? 'GroupChecklist' : 'Checklist'}
        class={styles.subtitle}
      />
      <div class={styles.list}>
        <For each={checklist.todo.list}>
          {(item) => {
            const [completedById, setCompletedById] = createSignal<PeerId>(0);
            createEffect(() => {
              const completion = completionsById()[item.id];
              if(completion) {
                setCompletedById(getPeerId(completion.completed_by));
              }
            })

            return (
              <div
                class={classNames(
                  styles.item,
                  isReadonly() && styles.itemReadonly,
                  completionsById()[item.id] && styles.itemCompleted
                )}
                role="checkbox"
                aria-checked={Boolean(completionsById()[item.id])}
                aria-label={wrapPlainText(item.title.text, item.title.entities)}
                aria-readonly={isReadonly() ? 'true' : undefined}
                tabindex={isReadonly() || !Modes.a11y ? undefined : 0}
                onClick={(evt) => {
                  // * a link in the task opens and leaves the task as it is
                  if((evt.target as HTMLElement).closest('a, [onclick]')) return;

                  cancelEvent(evt);
                  handleClick(item.id);
                }}
                onKeyDown={(evt) => !isReadonly() && buttonKeyDown(evt)}
                data-checklist-item-id={item.id}
              >
                {isReadonly() ? (
                  <div class={styles.itemIcon}>
                    {completionsById()[item.id] ? (
                      <IconTsx icon='check1'/>
                    ) : (
                      <div class={styles.itemIconDot}/>
                    )}
                  </div>
                ) : (
                  <div class={styles.itemCheckbox}>
                    {/* the row is the checkbox only with the keyboard layer; without it the native one is back */}
                    {Modes.a11y ? (
                      <div
                        class={classNames(
                          'checkbox-field',
                          'checkbox-without-caption',
                          completionsById()[item.id] && styles.checkboxChecked
                        )}
                        aria-hidden="true"
                      >
                        <div class="checkbox-box">
                          <div class="checkbox-box-border" />
                          <div class="checkbox-box-background" />
                          <svg class="checkbox-box-check" viewBox="0 0 24 24">
                            <use href="#check" x="-1" />
                          </svg>
                        </div>
                      </div>
                    ) : (
                      <CheckboxFieldTsx
                        checked={Boolean(completionsById()[item.id])}
                      />
                    )}
                    <AvatarNewTsx
                      peerId={completedById()}
                      size={22}
                    />
                  </div>
                )}
                <div class={styles.itemTitle}>
                  <span class={styles.itemTitleText} dir="auto">{wrapEmojiTextWithEntities(item.title)}</span>
                  <Show when={isGroupChecklist() && completionsById()[item.id]} keyed>
                    {(it) => (
                      <PeerTitleTsx
                        class={styles.itemCompletedBy}
                        peerId={getPeerId(it.completed_by)}
                        onlyFirstName
                      />
                    )}
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>
      <div class={styles.completed}>
        <I18nTsx
          key="ChecklistCompleted"
          args={[String(checklist.completions?.length ?? 0), String(checklist.todo.list.length)]}
        />
      </div>
    </div>
  )
}
