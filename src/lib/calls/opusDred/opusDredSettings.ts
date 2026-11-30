/**
 * Where Opus DRED is switched, as in Telegram for iOS — and off altogether in
 * this browser by Settings → Experimental (Modes.opusDred, ?noOpusDred=1):
 * - group calls: `group_call_dred_loss` in the app config — `false` or 0
 *   sends none, `true` sends with a loss figure of 25%, a number is that loss
 *   figure in percent (0…100); absent, or of another type, 25 (on). The
 *   receive side is on unless `web_killswitch_disable_group_call_dred_receive`
 *   (the web's counterpart of iOS's `ios_killswitch_disable_group_call_dred_receive`)
 *   is `true` or a number other than 0;
 * - 1:1 calls: `audio_dred` in the call's custom parameters, which tgcalls
 *   reads on both ends — only a JSON `false` turns DRED off for the call,
 *   sending and receiving.
 */

/** The loss figure `true` stands for, the one the iOS quality test used. */
export const DEFAULT_GROUP_DRED_LOSS_PERCENT = 25;

export type GroupCallDredSettings = {
  /** The loss figure group senders tell libopus; 0: no DRED sent. */
  sendLossPercent: number,
  receive: boolean
};

/** `group_call_dred_loss` as a loss figure: 0 for none. */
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

/** Whether a 1:1 call has DRED by its custom parameters' `audio_dred` (the value as parsed). */
export function isP2PCallDredRequested(audioDred: unknown) {
  return audioDred !== false;
}
