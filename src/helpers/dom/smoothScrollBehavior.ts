import liteMode from '@helpers/liteMode';

export default function smoothScrollBehavior(): ScrollBehavior {
  return liteMode.isAvailable('motion') ? 'smooth' : 'auto';
}
