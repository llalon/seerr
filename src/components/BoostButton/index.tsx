import Button from '@app/components/Common/Button';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { BoltIcon, RocketLaunchIcon } from '@heroicons/react/24/solid';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import { useIntl } from 'react-intl';
import { twMerge } from 'tailwind-merge';

const messages = defineMessages('components.BoostButton', {
  boost: 'Boost',
  superBoost: 'Super Boost',
});

interface BoostButtonProps {
  requests?: Pick<MediaRequest, 'is4k' | 'requestedBy' | 'status' | 'type'>[];
  media?: Pick<Media, 'status' | 'status4k'>;
  buttonSize?: 'sm' | 'md';
  className?: string;
  compact?: boolean;
}

const BoostButton = ({
  requests,
  media,
  buttonSize,
  className,
  compact = false,
}: BoostButtonProps) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();

  if (!user || !media) {
    return null;
  }

  const canBoost = requests?.some((request) => {
    if (
      request.requestedBy?.id !== user.id ||
      (request.status !== MediaRequestStatus.PENDING &&
        request.status !== MediaRequestStatus.APPROVED)
    ) {
      return false;
    }

    const mediaStatus = request.is4k ? media.status4k : media.status;
    if (
      mediaStatus === MediaStatus.AVAILABLE ||
      mediaStatus === MediaStatus.BLOCKLISTED
    ) {
      return false;
    }

    const requestPermission = request.is4k
      ? Permission.REQUEST_4K
      : Permission.REQUEST;
    const typePermission =
      request.type === MediaType.MOVIE
        ? request.is4k
          ? Permission.REQUEST_4K_MOVIE
          : Permission.REQUEST_MOVIE
        : request.is4k
          ? Permission.REQUEST_4K_TV
          : Permission.REQUEST_TV;

    return hasPermission([requestPermission, typePermission], { type: 'or' });
  });

  if (!canBoost) {
    return null;
  }

  const labelClassName = compact ? 'sr-only sm:not-sr-only' : undefined;

  return (
    <div className={twMerge('flex gap-2', className)}>
      <Button
        type="button"
        buttonType="warning"
        buttonSize={buttonSize}
        className="grow"
      >
        <BoltIcon aria-hidden="true" />
        <span className={labelClassName}>
          {intl.formatMessage(messages.boost)}
        </span>
      </Button>
      <Button
        type="button"
        buttonType="success"
        buttonSize={buttonSize}
        className="grow"
      >
        <RocketLaunchIcon aria-hidden="true" />
        <span className={labelClassName}>
          {intl.formatMessage(messages.superBoost)}
        </span>
      </Button>
    </div>
  );
};

export default BoostButton;
