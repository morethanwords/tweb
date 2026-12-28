import {onCleanup} from 'solid-js';
import {Middleware} from '@helpers/middleware';
import {DialogFilter, InputPeer, TextWithEntities} from '@layer';
import {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import {logger, LogTypes} from '@lib/logger';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import {sortFoldersByPlace} from '@appManagers/utils/dialogs/getFolderTabsOrder';
import rootScope from '@lib/rootScope';
import {MyDialogFilter} from '@lib/storages/filters';
import wrapFolderTitle from '@components/wrappers/folderTitle';
import makeError from '@helpers/makeError';
import type {AppManagers} from '@lib/managers';
import isRTL from '@helpers/string/isRTL';
import styles from '@components/searchableDropdownMenu/styles.module.scss';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';


export const log = logger('AddToFolderDropdownMenu', LogTypes.Debug);

export async function fetchDialogFilters() {
  const filters = await rootScope.managers.filtersStorage.getDialogFilters();

  return sortFoldersByPlace(filters.filter(filter => filter.id !== FOLDER_ID_ARCHIVE && filter.id !== FOLDER_ID_ALL));
}

/** The lists of a folder with these chats taken out; `myId` is whom an input peer of Saved Messages stands for. */
const without = (dropped: PeerId[], myId: PeerId) => {
  const ids = new Set(dropped);
  return {
    peerIds: (peerIds: PeerId[] = []) => peerIds.filter((peerId) => !ids.has(peerId)),
    inputPeers: (inputPeers: InputPeer[] = []) => inputPeers.filter((inputPeer) => !ids.has(getPeerIdWithSelf(inputPeer, myId)))
  };
};

const getInputPeers = (managers: AppManagers, peerIds: PeerId[]) => {
  return Promise.all(peerIds.map((peerId) => managers.appPeersManager.getInputPeerById(peerId)));
};

const takesChatTypes = ({pFlags}: DialogFilter.dialogFilter) => !!(pFlags.contacts || pFlags.non_contacts || pFlags.groups || pFlags.broadcasts || pFlags.bots);

// * said before the request, as tdesktop does (choose_filter_box.cpp): a removed chat goes to the excluded ones, held to the same limit
async function assertFitsFolder(managers: AppManagers, peerIds: PeerId[]) {
  if(peerIds.length > await managers.apiManager.getLimit('folderPeers')) {
    throw makeError('FILTER_INCLUDE_TOO_MUCH');
  }
}

/** All the chats in one edit: the folder is sent whole, so an edit per chat would undo the one before it. */
export async function addToFilter(filter: MyDialogFilter, ...peerIds: PeerId[]) {
  const managers = bindManagersToSession(rootScope.managers);
  const {myId} = rootScope;
  log.debug('addToFilter before', filter);
  filter = {...filter};

  if(filter._ === 'dialogFilter') {
    const rest = without(peerIds, myId);
    filter.excludePeerIds = rest.peerIds(filter.excludePeerIds);
    filter.exclude_peers = rest.inputPeers(filter.exclude_peers);
  }

  // a pinned chat is in the folder already
  const toInclude = without(filter.pinnedPeerIds || [], myId).peerIds(peerIds);

  if(toInclude.length) {
    const rest = without(toInclude, myId);
    filter.includePeerIds = [...rest.peerIds(filter.includePeerIds), ...toInclude];
    filter.include_peers = [...rest.inputPeers(filter.include_peers), ...await getInputPeers(managers, toInclude)];
    await assertFitsFolder(managers, filter.includePeerIds);
  }

  log.debug('addToFilter after', filter);

  await managers.filtersStorage.updateDialogFilter(filter);
}

export async function removeFromFilter(filter: MyDialogFilter, ...peerIds: PeerId[]) {
  const managers = bindManagersToSession(rootScope.managers);
  const rest = without(peerIds, rootScope.myId);
  log.debug('removeFromFilter before', filter);
  filter = {...filter};

  filter.includePeerIds = rest.peerIds(filter.includePeerIds);
  filter.include_peers = rest.inputPeers(filter.include_peers);

  filter.pinnedPeerIds = rest.peerIds(filter.pinnedPeerIds);
  filter.pinned_peers = rest.inputPeers(filter.pinned_peers);

  // * a folder of chosen chats alone has nothing to exclude from (as TDLib keeps it), and one with exclusions cannot be shared
  if(filter._ === 'dialogFilter' && !takesChatTypes(filter)) {
    filter.excludePeerIds = [];
    filter.exclude_peers = [];
  } else if(filter._ === 'dialogFilter') {
    filter.excludePeerIds = [...rest.peerIds(filter.excludePeerIds), ...peerIds];
    filter.exclude_peers = [...rest.inputPeers(filter.exclude_peers), ...await getInputPeers(managers, peerIds)];
    await assertFitsFolder(managers, filter.excludePeerIds);
  }

  log.debug('removeFromFilter after', filter);

  await managers.filtersStorage.updateDialogFilter(filter);
}

export function wrapFolderTitleInSpan(title: TextWithEntities.textWithEntities, middleware: Middleware) {
  const span: HTMLSpanElement = document.createElement('span');
  const fragment = wrapFolderTitle(title, middleware, true);

  span.append(fragment);
  // * the direction of the title's own text, as `dir="auto"` would find it - set outright, so the
  // * menu's direction does not override it and the highlighting can read it
  const rtl = isRTL(span.textContent);
  span.dir = rtl ? 'rtl' : 'ltr';

  const renderer = span.querySelector<CustomEmojiRendererElement>('custom-emoji-renderer-element');
  renderer?.setTextColor('primary-text-color');

  const treeWalker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);

  const nodes: Node[] = [];
  const charSpansGroups: HTMLElement[][] = [];

  while(treeWalker.nextNode()) {
    nodes.push(treeWalker.currentNode);
  }

  for(const node of nodes) {
    const fragment = document.createDocumentFragment();

    const charSpans = (node.nodeValue || '').split('').map(char => {
      const charSpan = document.createElement('span');
      charSpan.innerText = char;
      return charSpan;
    });

    charSpansGroups.push(charSpans);
    fragment.append(...charSpans);

    node.parentNode?.replaceChild(fragment, node);
  }

  return {
    span,
    charSpansGroups,
    rtl
  };
}

export function highlightTextNodes(nodeGroups: HTMLElement[][], indicies: number[], rtl?: boolean) {
  // These CSS classes mark physical left and right edges, so glyph order reverses their use in an RTL title.
  const [firstCharClass, lastCharClass] = rtl ? [styles.end, styles.start] : [styles.start, styles.end];
  let acc = 0;

  const toCleanup: HTMLElement[] = [];

  for(const nodeGroup of nodeGroups) {
    const n = nodeGroup.length;

    const localIndicies = indicies.filter(i => i >= acc && i < acc + n).map(i => i - acc);
    const m = localIndicies.length;

    acc += n;

    for(let i = 0; i < m; i++) {
      let j = i;
      while(j < m - 1 && localIndicies[j + 1] - 1 === localIndicies[j]) j++;

      if(j === i) {
        const li = localIndicies[i];
        const nodeSingle = nodeGroup[li];
        nodeSingle.classList.add(styles.Char, styles.single);
        toCleanup.push(nodeSingle);
        continue;
      }

      const nodeStart = nodeGroup[localIndicies[i]];
      const nodeEnd = nodeGroup[localIndicies[j]];

      nodeStart.classList.add(styles.Char, firstCharClass);
      nodeEnd.classList.add(styles.Char, lastCharClass);

      toCleanup.push(nodeStart, nodeEnd);

      for(let k = i + 1; k < j; k++) {
        const nodeMiddle = nodeGroup[localIndicies[k]];
        nodeMiddle.classList.add(styles.Char, styles.middle);
        toCleanup.push(nodeMiddle);
      }

      i = j;
    }
  }

  onCleanup(() => {
    toCleanup.forEach(el => {
      el.className = '';
    });
  });
}
