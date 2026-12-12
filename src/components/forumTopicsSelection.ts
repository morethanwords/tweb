import showDeleteDialogPopup from '@components/popups/deleteDialog';
import showPinLimitReached from '@components/showPinLimitReached';
import {
  DialogsSelectionBase,
  DialogsSelectionBaseOptions,
  DialogsSelectionMenuItem,
  MENU_ITEM_DELETE,
  MENU_ITEM_READ,
  MENU_ITEMS_MUTE,
  MENU_ITEMS_PIN
} from '@components/dialogsSelectionBase';
import {CAN_HIDE_TOPIC} from '@appManagers/constants';
import type {TopicsSelectionActions} from '@appManagers/utils/dialogs/topicsSelectionActions';
import {LangPackKey} from '@lib/langPack';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type TopicsSelectionAction = keyof TopicsSelectionActions;

const HIDE_ITEMS: DialogsSelectionMenuItem<TopicsSelectionAction>[] = CAN_HIDE_TOPIC ? [
  {action: 'hide', direction: true, icon: 'hide', text: 'Hide'},
  {action: 'hide', direction: false, icon: 'hide', text: 'EditTopicHide'}
] : [];

const MENU_ITEMS: DialogsSelectionMenuItem<TopicsSelectionAction>[] = [
  MENU_ITEM_READ,
  ...MENU_ITEMS_PIN,
  ...MENU_ITEMS_MUTE,
  {action: 'close', direction: true, icon: 'lock', text: 'CloseTopic'},
  {action: 'close', direction: false, icon: 'lockoff', text: 'RestartTopic'},
  ...HIDE_ITEMS,
  MENU_ITEM_DELETE
];

export default class ForumTopicsSelection extends DialogsSelectionBase<TopicsSelectionAction> {
  protected countLangKey: LangPackKey = 'TopicsSelected';

  constructor(options: DialogsSelectionBaseOptions) {
    super(options);

    this.compactPlate = true;
  }

  private get peerId() {
    return this.getFilterId() as PeerId;
  }

  protected getMenuItems() {
    return MENU_ITEMS;
  }

  public canSelect(element: HTMLElement) {
    return this.isRowOfList(element) &&
      !!element.dataset.threadId &&
      !element.dataset.mid;
  }

  protected async updateActions() {
    this.actions = await this.managers.appMessagesManager.getTopicsSelectionActions(this.peerId, this.getOrderedKeys());
  }

  protected async perform(action: TopicsSelectionAction, direction: boolean) {
    const peerId = this.peerId;
    const topicIds = this.getOrderedKeys();
    const {appMessagesManager} = bindManagersToSession(this.managers);
    switch(action) {
      case 'read': {
        appMessagesManager.readTopics({peerId, topicIds});
        break;
      }

      case 'mute': {
        appMessagesManager.toggleDialogsMute({dialogs: topicIds.map((threadId) => ({peerId, threadId})), mute: direction});
        break;
      }

      case 'close': {
        appMessagesManager.toggleTopicsClosed({peerId, topicIds, closed: direction});
        break;
      }

      case 'hide': {
        appMessagesManager.editForumTopic({peerId, topicId: topicIds[0], hidden: direction});
        break;
      }

      case 'pin': {
        appMessagesManager.toggleDialogPin({peerId, topicOrSavedId: topicIds[0]})
        .catch((err: ApiError) => showPinLimitReached(err, {isTopic: true}));
        break;
      }

      case 'delete': {
        if(topicIds.length === 1) {
          showDeleteDialogPopup(peerId, undefined, () => this.cancelSelection(), topicIds[0]);
          return false;
        }

        const checked = await this.confirmDeletion({
          titleLangKey: 'DeleteTopics',
          titleLangArgs: [topicIds.length],
          descriptionLangKey: 'DeleteSelectedTopics'
        });
        if(!checked) {
          return false;
        }

        appMessagesManager.deleteTopics({peerId, topicIds});
        break;
      }
    }
  }
}
