// As in Telegram for iOS. `group_call_dred_loss`: false/0 sends none, true sends at 25%, a number is the loss in percent. The
// receive side is on unless `web_killswitch_disable_group_call_dred_receive` is true or nonzero. 1:1: only a JSON `false` for
// `audio_dred` turns it off, both directions (tgcalls reads it on both ends).

export const DEFAULT_GROUP_DRED_LOSS_PERCENT = 25;

export type GroupCallDredSettings = {
  sendLossPercent: number,
  receive: boolean
};

export function parseGroupCallDredLoss(value: unknown) {
  if(value === false) return 0;
  if(value === true) return DEFAULT_GROUP_DRED_LOSS_PERCENT;
  if(typeof(value) === 'number' && Number.isFinite(value)) return Math.round(Math.max(0, Math.min(100, value)));
  return DEFAULT_GROUP_DRED_LOSS_PERCENT;
}

export function isKillswitchOn(value: unknown) {
  return value === true || (typeof(value) === 'number' && value !== 0);
}

export function getGroupCallDredSettings(appConfig: MTAppConfig | undefined): GroupCallDredSettings {
  return {
    sendLossPercent: parseGroupCallDredLoss(appConfig?.group_call_dred_loss),
    receive: !isKillswitchOn(appConfig?.web_killswitch_disable_group_call_dred_receive)
  };
}

export function isP2PCallDredRequested(audioDred: unknown) {
  return audioDred !== false;
}
