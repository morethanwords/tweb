import {Component, createSignal, JSX, onMount, Show} from 'solid-js';
import {formatFullSentTime} from '@helpers/date';
import formatStarsIncome from '@helpers/formatStarsIncome';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import shake from '@helpers/dom/shake';
import formatDuration from '@helpers/formatDuration';
import clamp from '@helpers/number/clamp';
import {fixLocalDigits} from '@helpers/string/buggedNumbers';
import replaceNonNumber from '@helpers/string/replaceNonNumber';
import {i18n, LangPackKey} from '@lib/langPack';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import ButtonCorner from '@components/buttonCorner';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import InputField, {InputState} from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';
import {InputStarsField} from '@components/popups/makePaid';
import {InputRightNumber} from '@components/popups/payment';
import showDatePickerPopup from '@components/popups/datePicker';
import {setButtonLoader} from '@components/putPreloader';
import toastError from '@components/toastError';
import RangeStepsSelector from '@components/rangeStepsSelector';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import {ChatInvite} from './chatInviteLinkShared';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppEditChatInviteLinkTab} from '@components/solidJsTabs/tabs';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {getServerTime, getServerTimeMs} from '@stores/serverTime';
import {makeDateFromTimestamp} from '@helpers/date/makeDateFromTimestamp';

// tdlib's member_limit of an invite link
const MAX_USAGE_LIMIT = 99999;

export function findClosestDifference(array: Array<number>, difference: number) {
  const differences = array.map((value, idx) => {
    return {idx, diff: Math.abs(value - difference)};
  });

  return differences.sort((a, b) => a.diff - b.diff)[0];
}

const EditChatInviteLink: Component = () => {
  const [tab] = useSuperTab<typeof AppEditChatInviteLinkTab>();
  const promiseCollector = usePromiseCollector();
  const {chatId, invite} = tab.payload;
  // Only the name of such a link can be edited, as in tdlib
  const isSubscription = !!invite?.subscription_pricing;

  let nameInputField!: InputField;
  let usersLimitSelector: RangeStepsSelector<number | undefined>;
  let expirySelector: RangeStepsSelector<number | Date | undefined>;
  let paidLinkInputField: InputField;

  let timePeriodContent!: HTMLDivElement;
  let usersLimitContent!: HTMLDivElement;
  const [isBroadcast, setIsBroadcast] = createSignal(false);
  const [paidWrapper, setPaidWrapper] = createSignal<HTMLElement>();
  const [paidLink, setPaidLink] = createSignal(false);
  const [paidLinkDisabled, setPaidLinkDisabled] = createSignal(false);
  const [approveNewMembers, setApproveNewMembers] = createSignal(false);
  const [approveLocked, setApproveLocked] = createSignal<LangPackKey>();
  const approveCaption = () => approveLocked() ||
    (paidLink() ? 'InviteLink.AdminApproval.Disabled' : 'ApproveNewMembersDescription');
  const [usersLimitHidden, setUsersLimitHidden] = createSignal(false);

  const onPaidLinkChange = (checked: boolean) => {
    if(checked) {
      setApproveNewMembers(false);
      setUsersLimitHidden(false);
    }
    paidWrapper()?.classList.toggle('hide', !checked);
  };

  const onApproveNewMembersChange = (checked: boolean) => {
    setUsersLimitHidden(checked);
  };

  const getExpireDate = (value: Date | number) => value instanceof Date ? value.getTime() / 1000 | 0 : getServerTime() + value;
  let expireDate = 0;
  const [expiryTitle, setExpiryTitle] = createSignal<JSX.Element>(i18n('EditInvitation.Never'));
  const setExpiry = (timestamp: number) => {
    expireDate = timestamp;
    setExpiryTitle(!timestamp ? i18n('EditInvitation.Never') : formatFullSentTime(timestamp));
  };
  const refreshElapsedPeriod = () => {
    const step = expirySelector.value;
    if(typeof(step) === 'number' && expireDate <= getServerTime()) {
      setExpiry(getExpireDate(step));
    }
  };

  const build = async() => {
    const confirmBtn = ButtonCorner({className: 'is-visible', icon: 'check', ariaLabel: 'Save'});
    tab.content.append(confirmBtn);

    attachClickEvent(confirmBtn, async() => {
      const stars = !invite && paidLink() ? +paidLinkInputField.value : undefined;
      if(stars === 0) {
        paidLinkInputField.setError('SuggestedPosts.EnterPrice.Label');
        shake(paidLinkInputField.container);
        return;
      }

      const removeLoader = setButtonLoader(confirmBtn);
      refreshElapsedPeriod();

      const title = nameInputField.value;
      const requestNeeded = approveNewMembers();
      const usageLimit = requestNeeded ? 0 : (usersLimitSelector.value ?? 0);

      let chatInvite: ChatInvite;
      try {
        if(invite) {
          const result = await tab.managers.appChatInvitesManager.editExportedChatInvite({
            chatId,
            link: invite.link,
            title,
            ...(!isSubscription && {
              expireDate: expireDate === invite.expire_date ? undefined : expireDate,
              requestNeeded,
              usageLimit
            })
          });

          chatInvite = result.invite as ChatInvite;
        } else {
          chatInvite = await tab.managers.appChatInvitesManager.exportChatInvite({
            chatId,
            title,
            requestNeeded,
            usageLimit,
            expireDate,
            stars
          }) as ChatInvite;
        }
      } catch(err) {
        removeLoader();
        toastError(err as ApiError, 'invite link save error');
        return;
      }

      tab.eventListener.dispatchEvent('finish', chatInvite);
      tab.close();
    }, {listenerSetter: tab.listenerSetter});

    if(invite?.title) {
      nameInputField.setOriginalValue(invite.title);
    }

    const [isBroadcastChat, chat, appConfig] = await Promise.all([
      tab.managers.appChatsManager.isBroadcast(chatId),
      tab.managers.appChatsManager.getChat(chatId),
      tab.managers.apiManager.getAppConfig()
    ]);

    // Anybody joins a public chat through its own link, unless the chat itself takes everybody by approval
    if(
      chat._ === 'channel' &&
      getPeerActiveUsernames(chat).length &&
      !chat.pFlags.join_request &&
      !chat.pFlags.join_to_send
    ) {
      setApproveLocked(isBroadcastChat ? 'InviteLink.AdminApproval.PublicChannel' : 'InviteLink.AdminApproval.PublicGroup');
    }

    if(isBroadcastChat) {
      const wrapper = document.createElement('div');
      wrapper.classList.add('input-wrapper');
      const inputField = paidLinkInputField = InputStarsField({
        label: 'InviteLink.Subscription.Placeholder',
        max: appConfig.stars_subscription_amount_max,
        middleware: tab.middlewareHelper.get(),
        onValue: (stars) => {
          if(stars) paidLinkInputField?.setState(InputState.Neutral);
          const rate = appConfig.stars_usd_withdraw_rate_x1000;
          rightLabel.replaceChildren(...(stars && rate ? [
            i18n('InviteLink.Subscription.Price', [formatStarsIncome(stars, rate)])
          ] : []));
        }
      });

      const rightLabel = document.createElement('span');
      rightLabel.classList.add('input-field-right-label');
      inputField.container.append(rightLabel);

      wrapper.append(inputField.container);
      inputField.value = '' + 500;

      setPaidWrapper(wrapper);

      setIsBroadcast(true);

      setPaidLink(isSubscription);
      onPaidLinkChange(isSubscription);

      if(isSubscription) {
        paidLinkInputField.value = '' + invite!.subscription_pricing!.amount;
      }

      if(invite) {
        setPaidLinkDisabled(true);
        paidLinkInputField.container.classList.add('disable-hover');
      }
    }

    {
      const range: typeof expirySelector = expirySelector = new RangeStepsSelector({
        generateStep: (value) => {
          if(value === undefined) return ['∞', undefined];
          const formatted = formatDuration(value instanceof Date ? getExpireDate(value) - getServerTime() : value, 1);
          return [wrapFormattedDuration(formatted, false), value];
        },
        generateSteps: (values) => {
          return [
            ...values.map(range.generateStep),
            ['∞', undefined]
          ];
        },
        onValue: (value) => {
          setExpiry(value ? getExpireDate(value) : 0);
        },
        middleware: tab.middlewareHelper.get()
      });

      const setCustomTimestamp = (timestamp: number) => {
        const difference = timestamp - getServerTime();
        const closest = findClosestDifference(stepValues, difference);
        const newSteps = steps.slice();
        newSteps[closest.idx] = range.generateStep(new Date(timestamp * 1000));
        range.setSteps(newSteps, closest.idx);
      };

      const stepValues: number[] = [3600, 86400, 86400 * 7];
      const steps = range.generateSteps(stepValues);
      range.setSteps(steps, steps.length - 1);

      if(invite?.expire_date) {
        if(invite.expire_date > getServerTime()) setCustomTimestamp(invite.expire_date);
        else range.setSteps([[i18n('ExportedInvitation.Status.Expired'), new Date(invite.expire_date * 1000)], ...steps.slice(1)], 0);
      }

      const row = wrapSolidComponent(
        () => (
          <Row clickable={() => {
            let initDate: Date, shown: number;
            refreshElapsedPeriod();
            if(expireDate > getServerTime()) {
              shown = expireDate;
              initDate = makeDateFromTimestamp(shown);
            } else {
              initDate = makeDateFromTimestamp(getServerTime());
              initDate.setDate(initDate.getDate() + 7);
            }

            showDatePickerPopup({
              initDate,
              now: getServerTimeMs,
              withTime: true,
              // Keep the original seconds when confirming the same displayed minute. Rounding down can expire a link in its last minute.
              onPick: (timestamp) => setCustomTimestamp(shown && timestamp === shown - shown % 60 ? shown : timestamp),
              btnConfirmLangKey: 'Save'
            });
          }}>
            <Row.Title titleRight={expiryTitle()} titleRightSecondary>
              {i18n('EditInvitation.ExpiryDate')}
            </Row.Title>
          </Row>
        ),
        tab.middlewareHelper.get()
      );
      timePeriodContent.append(range.container, row);
    }

    {
      const range: typeof usersLimitSelector = usersLimitSelector = new RangeStepsSelector({
        generateStep: (value) => [value === undefined ? '∞' : '' + value, value],
        generateSteps: (values) => {
          return [
            ...values.map(range.generateStep),
            ['∞', undefined]
          ];
        },
        onValue: (value) => {
          setNumber(value);
        },
        middleware: tab.middlewareHelper.get()
      });

      const inputRightNumber = new InputRightNumber();
      const {input} = inputRightNumber;
      const [numberTitle, setNumberTitle] = createSignal<JSX.Element>(i18n('EditInvitation.Unlimited'));

      const onInput = () => {
        const number = +replaceNonNumber(fixLocalDigits(inputRightNumber.value));
        ignoreNextSet = true;
        // An erased limit or a zero is no limit, as in Android; the field stays, at its width, for another number to be typed
        if(!number) {
          input.value = '';
          range.setSteps(steps, steps.length - 1);
          return;
        }

        const value = clamp(number, stepValues[0], MAX_USAGE_LIMIT);
        inputRightNumber.value = '' + value;
        setCustomNumber(value);
      };

      tab.listenerSetter.add(input)('input', onInput);
      tab.listenerSetter.add(input)('focusout', () => {
        if(!input.value) setNumber();
      });

      const setCustomNumber = (value: number) => {
        const closest = findClosestDifference(stepValues, value);
        const newSteps = steps.slice();
        newSteps[closest.idx] = range.generateStep(value);
        range.setSteps(newSteps, closest.idx);
      };

      let ignoreNextSet = false;
      const setNumber = (value?: number) => {
        if(ignoreNextSet) {
          ignoreNextSet = false;
          return;
        }

        if(!value) {
          setNumberTitle(i18n('EditInvitation.Unlimited'));
        } else {
          inputRightNumber.value = '' + value;
          setNumberTitle(input);
        }
      };

      const stepValues = [1, 10, 50, 100];
      const steps = range.generateSteps(stepValues);
      range.setSteps(steps, steps.length - 1);

      if(invite?.usage_limit) {
        const value = Math.max(stepValues[0], invite.usage_limit);
        setNumber(value);
        setCustomNumber(value);
      }

      const row = wrapSolidComponent(
        () => (
          <Row clickable noRipple>
            <Row.Title titleRight={numberTitle()} titleRightSecondary>
              {i18n('EditInvitation.NumberOfUsers')}
            </Row.Title>
          </Row>
        ),
        tab.middlewareHelper.get()
      );
      usersLimitContent.append(range.container, row);

      tab.listenerSetter.add(row)('mousedown', (e) => {
        if(numberTitle() !== input) {
          setCustomNumber(stepValues[0]);
        }

        if(!findUpAsChild(e.target as HTMLElement, input)) {
          placeCaretAtEnd(input);
        }
      });
    }

    if(invite) {
      const value = !!invite.pFlags?.request_needed;
      setApproveNewMembers(value);
      setUsersLimitHidden(value);
    }
  };

  onMount(() => {
    promiseCollector.collect(build());
  });

  return (
    <>
      <Section caption="LinkNameHelp">
        <div class="input-wrapper">
          <InputFieldTsx
            label="LinkNameHint"
            maxLength={32}
            instanceRef={(ref) => nameInputField = ref}
          />
        </div>
      </Section>
      <Show when={isBroadcast()}>
        <Section caption={invite ? 'InviteLink.Subscription.Edit' : 'InviteLink.Subscription.Caption'}>
          <Row>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                signal={[paidLink, setPaidLink]}
                toggle
                disabled={paidLinkDisabled()}
                onChange={onPaidLinkChange}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('InviteLink.Subscription.Title')}</Row.Title>
          </Row>
          {paidWrapper()}
        </Section>
      </Show>
      <Section caption={approveCaption()}>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              signal={[approveNewMembers, setApproveNewMembers]}
              toggle
              disabled={!!approveLocked() || paidLink()}
              onChange={onApproveNewMembersChange}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('ApproveNewMembers')}</Row.Title>
        </Row>
      </Section>
      <Section name="LimitByPeriod" caption="TimeLimitHelp" classList={{hide: isSubscription}}>
        <div ref={timePeriodContent} />
      </Section>
      <Section name="LimitNumberOfUses" caption="UsesLimitHelp" classList={{hide: usersLimitHidden() || isSubscription}}>
        <div ref={usersLimitContent} />
      </Section>
    </>
  );
};

export default EditChatInviteLink;
