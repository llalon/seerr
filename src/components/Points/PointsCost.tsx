import Alert from '@app/components/Common/Alert';
import { usePoints } from '@app/hooks/usePoints';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Points.Cost', {
  cost: 'Points cost: {cost, number}',
  remaining: 'Balance after submission: {balance, number}',
  replacement:
    'The original pending Boost charge will be refunded to its payer.',
});

export default function PointsCost({
  type = 'requestCost',
  count = 1,
  userId,
  replacingPending = false,
}: {
  type?: 'requestCost' | 'boostCost' | 'superBoostCost';
  count?: number;
  replacingPending?: boolean;
  userId?: number;
}) {
  const intl = useIntl();
  const { settings, balance } = usePoints(userId);
  if (!settings) return null;
  const cost = settings[type] * count;
  return (
    <div className="mt-4" data-testid="points-cost">
      <Alert type="info" title={intl.formatMessage(messages.cost, { cost })}>
        {replacingPending && (
          <div>{intl.formatMessage(messages.replacement)}</div>
        )}
        {!replacingPending && balance !== undefined && (
          <div className={balance - cost < 0 ? 'text-red-400' : ''}>
            {intl.formatMessage(messages.remaining, {
              balance: balance - cost,
            })}
          </div>
        )}
      </Alert>
    </div>
  );
}
