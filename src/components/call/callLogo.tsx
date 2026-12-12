import {IconTsx} from '@components/iconTsx';
import MediaHeader from '@components/mediaHeader';
import styles from '@components/call/callLogo.module.scss';

export default function CallLogo(props: {icon: Icon}) {
  return (
    <MediaHeader.Sticker
      size={80}
      element={(
        <div class={styles.logo}>
          <IconTsx icon={props.icon} />
        </div>
      )}
    />
  );
}
