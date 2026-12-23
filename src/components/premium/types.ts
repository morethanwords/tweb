import type {HelpPremiumPromo, MessageAction, PaymentsCheckedGiftCode} from '@layer';
import type {PremiumPromoFeature} from '@components/premium/featuresConfig';
import type {Middleware} from '@helpers/middleware';
import type {AppManagers} from '@lib/managers';
import type ListenerSetter from '@helpers/listenerSetter';
import type {ChatSetPeerOptions} from '@lib/appImManager';

export type PremiumPromoData = {
  order: PremiumPromoFeatureType[],
  features: PremiumPromoFeature[],
  premiumPromo: HelpPremiumPromo,
  appConfig: MTAppConfig,
  isPremiumActive?: boolean,
  gift?: MessageAction.messageActionGiftPremium | PaymentsCheckedGiftCode,
  peerId?: PeerId,
  emojiStatusId?: DocId,
  isOut?: boolean,
  type: 'premium' | 'gift' | 'business',
  stack?: ChatSetPeerOptions['stack'],
  managers: AppManagers,
  middleware: Middleware,
  listenerSetter: ListenerSetter
};
