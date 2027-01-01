import Badge from '@app/components/Common/Badge';
import { usePoints } from '@app/hooks/usePoints';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Points.Balance', {
  balance: '{balance, number} points',
});

export default function PointsBalance({
  userId,
  className = '',
}: {
  userId?: number;
  className?: string;
}) {
  const intl = useIntl();
  const { balance } = usePoints(userId);
  if (balance === undefined) return null;
  return (
    <span className={className} data-testid="points-balance">
      <Badge badgeType={balance < 0 ? 'danger' : 'light'}>
        {intl.formatMessage(messages.balance, { balance })}
      </Badge>
    </span>
  );
}
