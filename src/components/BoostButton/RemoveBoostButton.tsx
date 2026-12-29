import ConfirmButton from '@app/components/Common/ConfirmButton';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { TrashIcon } from '@heroicons/react/24/solid';
import type { RequestBoostResponse } from '@server/interfaces/api/requestInterfaces';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.RemoveBoostButton', {
  removeBoost: 'Remove Boost',
  removeSuperBoost: 'Remove Super Boost',
  removeError: 'Could not remove the boost. Try again.',
});

interface RemoveBoostButtonProps {
  mediaId: number;
  requestId: number;
  className?: string;
  onRemove?: () => void;
}

const RemoveBoostButton = ({
  mediaId,
  requestId,
  className = '',
  onRemove,
}: RemoveBoostButtonProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const { addToast } = useToasts();
  const [removing, setRemoving] = useState(false);
  const { data: boosts, mutate } = useSWR<RequestBoostResponse[]>(
    hasPermission(Permission.MANAGE_REQUESTS)
      ? `/api/v1/request/boost?mediaId=${mediaId}`
      : null
  );
  const boost = boosts?.find((entry) => entry.requestId === requestId);
  if (!boost) return null;

  const removeBoost = async () => {
    setRemoving(true);
    try {
      await axios.delete(`/api/v1/request/boost/${boost.id}`, {
        params: { type: boost.isSuperBoost ? 'superBoost' : 'boost' },
      });
      await mutate(
        (current) => current?.filter((entry) => entry.id !== boost.id),
        {
          revalidate: false,
        }
      );
      onRemove?.();
    } catch {
      addToast(intl.formatMessage(messages.removeError), {
        appearance: 'error',
      });
      await mutate();
    } finally {
      setRemoving(false);
    }
  };

  return (
    <ConfirmButton
      className={className}
      confirmText={intl.formatMessage(globalMessages.areyousure)}
      disabled={removing}
      onClick={removeBoost}
    >
      <TrashIcon />
      <span>
        {intl.formatMessage(
          boost.isSuperBoost ? messages.removeSuperBoost : messages.removeBoost
        )}
      </span>
    </ConfirmButton>
  );
};

export default RemoveBoostButton;
