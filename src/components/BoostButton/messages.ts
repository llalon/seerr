import defineMessages from '@app/utils/defineMessages';
import type { IntlShape } from 'react-intl';

export const boostMessages = defineMessages('components.BoostButton', {
  boost: 'Boost',
  superBoost: 'Super Boost',
  edition4k: '{name} (4K)',
  boostStatus: '{name} · {status}',
  waitingForItem: 'Waiting for item',
  boosted: 'Boosted',
  superBoosted: 'Super Boosted',
});

export function formatBoostName(
  intl: IntlShape,
  isSuperBoost: boolean,
  is4k: boolean
) {
  const name = intl.formatMessage(
    isSuperBoost ? boostMessages.superBoost : boostMessages.boost
  );
  return is4k ? intl.formatMessage(boostMessages.edition4k, { name }) : name;
}
