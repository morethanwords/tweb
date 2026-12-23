import {FOLDER_ID_ALL} from '@appManagers/constants';
import {createAllChatsStorage, DIALOG_DATE as DATE} from '@/tests/helpers/dialogsStorage';

describe('dialogs of one date', () => {
  const setup = () => {
    const chats = createAllChatsStorage();
    const save = (userId: number, topMessage: number, options?: {keepPlace?: boolean}) => {
      return chats.save(userId, topMessage, DATE, options);
    };
    const {order} = chats;

    // A server page is saved from the bottom up, so the first row is saved last.
    save(100, 1);
    save(200, 1);
    expect(order()).toEqual([200, 100]);

    return {...chats, save};
  };

  test('keep their order when one of them is read or opened', () => {
    const {storage, order} = setup();

    storage.processDialogForFilters(storage.getDialogOnly(100 as PeerId));

    expect(order()).toEqual([200, 100]);
  });

  test('keep their order when one of them is refreshed on its own', () => {
    const {storage, save, order} = setup();

    const dialog = save(100, 1, {keepPlace: true});

    expect(order()).toEqual([200, 100]);
    expect(storage.getFolderDialogs(FOLDER_ID_ALL, false)[1]).toBe(dialog);
  });

  test('take the order of a page of the list', () => {
    const {save, order} = setup();

    save(100, 1);

    expect(order()).toEqual([100, 200]);
  });

  test('let the one with a new top message go first', () => {
    const {storage, dates, order} = setup();

    const dialog = storage.getDialogOnly(100 as PeerId);
    dates.set(`${100}_${2}`, DATE);
    dialog.top_message = 2;
    storage.processDialogForFilters(dialog);

    expect(order()).toEqual([100, 200]);
  });
});
