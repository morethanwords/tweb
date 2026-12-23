import {createResource, createSignal, Show} from 'solid-js';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {toastNew} from '@components/toast';
import {i18n} from '@lib/langPack';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';

export default function SponsoredToggle(props: {managers: AppManagers}) {
  const managers = props.managers;
  const [saved, {mutate}] = createResource(() => managers.appProfileManager.getProfile(rootScope.myId.toUserId())
  .then((userFull) => userFull ? !!userFull.pFlags?.sponsored_enabled : undefined, (): boolean => undefined));
  const [pending, setPending] = createSignal<boolean>();

  const enabled = () => pending() ?? saved();

  const toggle = async(value: boolean) => {
    setPending(value);
    try {
      await managers.appMessagesManager.toggleSponsoredMessages(value);
      mutate(value);
    } catch(err) {
      console.error('toggleSponsoredMessages error:', err);
      toastNew({langPackKey: 'Error.AnError'});
    } finally {
      setPending(undefined);
    }
  };

  return (
    <Show when={saved() !== undefined}>
      <Section name="ShowAdsTitle" caption="ShowAdsInfo">
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              checked={enabled()}
              toggle
              disabled={pending() !== undefined}
              onChange={toggle}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('ShowAds')}</Row.Title>
        </Row>
      </Section>
    </Show>
  );
}
