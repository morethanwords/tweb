import {JSX} from 'solid-js';

import Button from '@components/buttonTsx';
import RippleElement from '@components/rippleElement';
import Row from '@components/rowTsx';
import TelegramLogo from '@components/telegramLogo';
import {IS_ANDROID} from '@environment/userAgent';
import classNames from '@helpers/string/classNames';
import {i18n} from '@lib/langPack';
import {closeAppBanner} from '@stores/appBanner';

import styles from '@components/appBanner.module.scss';

if(import.meta.hot) import.meta.hot.accept();

/** The way to the Telegram app for those a search engine brought to Web K instead of telegram.org */
export default function AppBanner(props: {class?: string}): JSX.Element {
  return (
    <Row class={props.class}>
      <Row.Media size="40">
        <TelegramLogo />
      </Row.Media>
      <Row.Title class="text-bold">{i18n('AppName')}</Row.Title>
      <Row.Subtitle>{i18n(IS_ANDROID ? 'Login.App.GooglePlay' : 'Stars.Transaction.AppStore')}</Row.Subtitle>
      <Row.RightContent class={styles.buttons}>
        {/* in this tab: the store's app opens over the page, where a new tab would be left empty behind it */}
        <RippleElement
          component="a"
          class={classNames('btn-primary btn-color-primary btn-control btn-control-small', styles.install)}
          href={IS_ANDROID ? 'https://telegram.org/dl/android' : 'https://telegram.org/dl/ios'}
        >
          {i18n('Login.App.Install')}
        </RippleElement>
        <Button.Icon icon="close" onClick={closeAppBanner} />
      </Row.RightContent>
    </Row>
  );
}
