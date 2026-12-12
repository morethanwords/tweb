import {JSX} from 'solid-js';
import type {TextWithEntities} from '@layer';
import classNames from '@helpers/string/classNames';
import FolderTitleTsx from '@components/folderTitleTsx';
import styles from '@components/folderTags/folderTag.module.scss';

export const FOLDER_TAG_MORE_COLOR = 5;

export const getFolderTagColorClassName = (color: number) => styles[`color${color}` as keyof typeof styles];

export function FolderTagColorDot(props: {color: number, class?: string}) {
  return <span class={classNames(styles.dot, getFolderTagColorClassName(props.color), props.class)} />;
}

export default function FolderTag(props: {
  color: number,
  title?: TextWithEntities,
  class?: string,
  dir?: 'ltr' | 'rtl' | 'auto',
  children?: JSX.Element
}) {
  return (
    <span
      class={classNames(styles.tag, getFolderTagColorClassName(props.color), 'folder-tag', props.class)}
      dir={props.dir ?? (props.title ? 'auto' : undefined)}
    >
      {props.title ? <FolderTitleTsx title={props.title} /> : props.children}
    </span>
  );
}
