import Badge from '@app/components/Common/Badge';
import useRequestBoosts from '@app/hooks/useRequestBoosts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import { RequestBoostStatus } from '@server/constants/media';
import { useIntl } from 'react-intl';
import { boostMessages, formatBoostName } from './messages';

const statusMessages = {
  [RequestBoostStatus.PENDING]: globalMessages.pending,
  [RequestBoostStatus.APPROVED]: globalMessages.approved,
  [RequestBoostStatus.DECLINED]: globalMessages.declined,
  [RequestBoostStatus.FAILED]: globalMessages.failed,
};

interface BoostStatusBadgeProps {
  mediaId?: number;
  is4k?: boolean;
}

const BoostStatusBadge = ({ mediaId, is4k = false }: BoostStatusBadgeProps) => {
  const intl = useIntl();
  const { user } = useUser();
  const { data: boosts } = useRequestBoosts(user ? mediaId : undefined);
  const boost = boosts?.find((entry) => entry.is4k === is4k);
  if (!boost) return null;

  let label: string;
  if (boost.status === RequestBoostStatus.APPLIED) {
    const name = intl.formatMessage(
      boost.isSuperBoost ? boostMessages.superBoosted : boostMessages.boosted
    );
    label = is4k ? intl.formatMessage(boostMessages.edition4k, { name }) : name;
  } else {
    const status =
      boost.waitingForItem &&
      (boost.status === RequestBoostStatus.PENDING ||
        boost.status === RequestBoostStatus.APPROVED)
        ? boostMessages.waitingForItem
        : statusMessages[boost.status];
    label = intl.formatMessage(boostMessages.boostStatus, {
      name: formatBoostName(intl, boost.isSuperBoost, is4k),
      status: intl.formatMessage(status),
    });
  }

  return (
    <Badge
      badgeType={boost.isSuperBoost ? 'success' : 'warning'}
      className="max-w-full !whitespace-normal"
    >
      {label}
    </Badge>
  );
};

export default BoostStatusBadge;
