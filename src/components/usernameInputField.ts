import ListenerSetter from '@helpers/listenerSetter';
import debounce from '@helpers/schedulers/debounce';
import {LangPackKey} from '@lib/langPack';
import InputField, {InputFieldOptions, InputState} from '@components/inputField';
import {isUsernameValid} from '@lib/richTextProcessor/validators';
import {AppManagers} from '@lib/managers';

/** The name typed after `head`, whatever the edit left of it: a paste over the whole field, a full link, a character erased from it */
function stripHead(value: string, head: string) {
  // * one character is a name begun over the whole field, "t" too
  if(!value || (value.length > 1 && head.startsWith(value))) {
    return '';
  }

  const index = value.lastIndexOf(head);
  if(index !== -1) {
    return value.slice(index + head.length);
  }

  const isCut = [...head].some((_, idx) => value.startsWith(head.slice(0, idx) + head.slice(idx + 1)));
  return isCut ? value.slice(head.length - 1) : value;
}

export class UsernameInputField extends InputField {
  private checkUsernamePromise: Promise<any> | undefined;
  private checkUsernameDebounced: (username: string) => void;
  public options: InputFieldOptions & {
    peerId?: PeerId,
    listenerSetter: ListenerSetter,
    onChange?: () => void,
    invalidText: LangPackKey,
    takenText: LangPackKey,
    availableText: LangPackKey,
    head?: string
  };
  public error: ApiError | undefined;

  constructor(
    options: UsernameInputField['options'],
    private managers: AppManagers
  ) {
    super(options);

    this.checkUsernameDebounced = debounce(this.checkUsername.bind(this), 150, false, true);

    options.listenerSetter.add(this.input)('input', () => {
      const value = this.getValue();

      this.error = undefined;
      if(value === this.originalValue || !value.length) {
        this.setState(InputState.Neutral);
        this.options.onChange?.();
        return;
      } else if(!isUsernameValid(value)) {
        this.setError(this.options.invalidText);
      } else {
        this.setState(InputState.Neutral);
      }

      if(this.input.classList.contains('error')) {
        this.options.onChange?.();
        return;
      }

      this.checkUsernameDebounced(value);
    });
  }

  public getValue() {
    let value = this.value;
    if(this.options.head) {
      value = stripHead(value, this.options.head);
      this.setValueSilently(this.options.head + value);
    }

    return value;
  }

  private checkUsername(username: string) {
    if(this.checkUsernamePromise) return;

    this.error = undefined;
    let checkPromise: Promise<any>
    if(this.options.peerId) {
      checkPromise = this.managers.appChatsManager.checkUsername(this.options.peerId.toChatId(), username);
    } else {
      checkPromise = this.managers.appUsersManager.checkUsername(username);
    }

    const promise = this.checkUsernamePromise = checkPromise.then((available) => {
      if(this.getValue() !== username) return;

      if(available) {
        this.setState(InputState.Valid, this.options.availableText);
      } else {
        this.setError(this.options.takenText);
      }
    }, (err: ApiError) => {
      if(this.getValue() !== username) return;

      this.error = err;
      switch(err.type) {
        case 'USERNAME_OCCUPIED':
        case 'USERNAME_PURCHASE_AVAILABLE': {
          this.setError(this.options.takenText);
          break;
        }

        case 'USERNAME_INVALID': {
          this.setError(this.options.invalidText);
          break;
        }

        case 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH': {
          this.setError('LimitReached');
          break;
        }

        default: {
          this.setError('Error.AnError');
          break;
        }
      }
    }).then(() => {
      if(this.checkUsernamePromise === promise) {
        this.checkUsernamePromise = undefined;
      }

      this.options.onChange?.();

      const value = this.getValue();
      if(value !== username && this.isValidToChange() && isUsernameValid(value)) {
        this.checkUsername(value);
      }
    });
  };
}
