import AvatarEdit, {AvatarEditPayload} from '@components/avatarEdit';
import InputField from '@components/inputField';
import ListenerSetter from '@helpers/listenerSetter';
import ButtonCorner from '@components/buttonCorner';
import safeAssign from '@helpers/object/safeAssign';
import {NULL_PEER_ID} from '@appManagers/constants';
import {Middleware} from '@helpers/middleware';
import {avatarNew} from '@components/avatarNew';
import Modes from '@config/modes';
import type Scrollable from '@components/scrollable';

export default class EditPeer {
  public nextBtn: HTMLButtonElement;

  public uploadAvatar: AvatarEditPayload | undefined;
  public avatarEdit: AvatarEdit;
  public avatarElem: ReturnType<typeof avatarNew>;

  private inputFields: InputField[];
  private listenerSetter: ListenerSetter;

  private peerId: PeerId;

  private _disabled = false;
  private avatarSize = 120;

  constructor(options: {
    peerId?: EditPeer['peerId'],
    inputFields: EditPeer['inputFields'],
    listenerSetter: ListenerSetter,
    doNotEditAvatar?: boolean,
    withoutAvatar?: boolean,
    nextBtn?: HTMLButtonElement,
    avatarSize?: number,
    popupOptions?: ConstructorParameters<typeof AvatarEdit>[1],
    middleware: Middleware
  }) {
    safeAssign(this, options);

    this.peerId ||= NULL_PEER_ID;

    if(!this.nextBtn) {
      this.nextBtn = ButtonCorner({icon: 'check', ariaLabel: 'Save'});
    } else if(!this.nextBtn.classList.contains('btn-corner')) {
      this.handleChange = () => {
        this.nextBtn.toggleAttribute('disabled', !this.isChanged() || this.disabled);
      };
    }

    if(!options.withoutAvatar) {
      this.avatarElem = avatarNew({
        middleware: options.middleware,
        size: this.avatarSize,
        peerId: this.peerId
      });
      this.avatarElem.node.classList.add('avatar-placeholder');

      if(!options.doNotEditAvatar) {
        this.avatarEdit = new AvatarEdit((payload) => {
          this.uploadAvatar = payload;
          this.handleChange();
          if(payload) this.avatarElem.node.remove();
          else this.avatarEdit.container.append(this.avatarElem.node);
        }, options.popupOptions);

        this.avatarEdit.container.append(this.avatarElem.node);
        options.middleware.onDestroy(() => this.avatarEdit.clear());
      }
    }

    this.inputFields.forEach((inputField) => {
      this.listenerSetter.add(inputField.input)('input', this.handleChange);
    });

    this.handleChange();
  }

  public get disabled() {
    return this._disabled;
  }

  public set disabled(value) {
    this._disabled = value;
    this.inputFields.forEach((inputField) => inputField.input.toggleAttribute('disabled', value));
    this.handleChange();
  }

  public lockWithPromise(promise: Promise<any>, unlockOnSuccess = false) {
    this.disabled = true;
    promise.then(() => {
      if(unlockOnSuccess) {
        this.disabled = false;
      }
    }, () => {
      this.disabled = false;
    });
  }

  public isChanged = () => {
    if(this.uploadAvatar) {
      return true;
    }

    let changedLength = 0, requiredLength = 0, requiredValidLength = 0;
    this.inputFields.forEach((inputField) => {
      if(inputField.isValid()) {
        if(inputField.isChanged()) {
          ++changedLength;
        }

        if(inputField.required) {
          ++requiredValidLength;
        }
      }

      if(inputField.required) {
        ++requiredLength;
      }
    });

    return requiredLength === requiredValidLength && changedLength > 0;
  };

  /**
   * Shows the first field that was changed to what can't be saved, and tells whether there is one: nothing is saved
   * by halves then. A field that was too long already, and wasn't touched, holds nothing back
   */
  public showInvalidField(scrollable: Scrollable) {
    const inputField = this.inputFields.find((inputField) => inputField.isChanged() && !inputField.isValid());
    if(!inputField) return false;
    scrollable.scrollIntoViewNew({element: inputField.container, position: 'center'});
    if(Modes.a11y) inputField.input.focus({preventScroll: true});
    return true;
  }

  public handleChange = () => {
    this.nextBtn.classList.toggle('is-visible', this.isChanged());
  };
}
