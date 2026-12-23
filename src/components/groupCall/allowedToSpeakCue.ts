import getGroupCallAudioAsset from '@components/groupCall/getAudioAsset';
import {toastNew} from '@components/toast';

export default function notifyAllowedToSpeak() {
  getGroupCallAudioAsset().play({name: 'allowtalk'});
  toastNew({langPackKey: 'VoiceChat.YouCanNowSpeak'});
}
