import Alert from '@app/components/Common/Alert';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { BoltIcon, RocketLaunchIcon } from '@heroicons/react/24/solid';
import { RequestBoostStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { RequestBoostResponse } from '@server/interfaces/api/requestInterfaces';
import {
  boostReviewActions,
  canBoostRequest,
  getBoostTarget,
} from '@server/lib/boostEligibility';
import { hasBoostPermission } from '@server/lib/boostPermissions';
import axios from 'axios';
import { Fragment, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import { twMerge } from 'tailwind-merge';

const messages = defineMessages('components.BoostButton', {
  boost: 'Boost',
  superBoost: 'Super Boost',
  edition4k: '{name} (4K)',
  boostStatus: '{name} · {status}',
  autoApproveNotice: '{name} will be approved automatically.',
  pendingApprovalNotice: '{name} will need approval from a request manager.',
  waitingForItemNotice:
    'A request manager can approve {name} once the item is linked in Radarr or Sonarr.',
  waitingForItem: 'Waiting for item',
  applied: 'Applied',
  updateError: 'Could not update this boost. Refresh and try again.',
  approveBoost: 'Approve Boost',
  declineBoost: 'Decline Boost',
  retryBoost: 'Retry Boost',
});

const boostButtons = [
  {
    isSuperBoost: false,
    permission: 'boost',
    autoApprovePermission: 'autoApproveBoost',
    buttonType: 'warning',
    Icon: BoltIcon,
  },
  {
    isSuperBoost: true,
    permission: 'superBoost',
    autoApprovePermission: 'autoApproveSuperBoost',
    buttonType: 'success',
    Icon: RocketLaunchIcon,
  },
] as const;

const reviewButtons = {
  approve: { label: messages.approveBoost, buttonType: 'success' },
  decline: { label: messages.declineBoost, buttonType: 'danger' },
  retry: { label: messages.retryBoost, buttonType: 'primary' },
} as const;

const statusMessages = {
  [RequestBoostStatus.PENDING]: globalMessages.pending,
  [RequestBoostStatus.APPROVED]: globalMessages.approved,
  [RequestBoostStatus.DECLINED]: globalMessages.declined,
  [RequestBoostStatus.APPLIED]: messages.applied,
  [RequestBoostStatus.FAILED]: globalMessages.failed,
};

interface BoostButtonProps {
  requests?: Pick<MediaRequest, 'id' | 'is4k' | 'status' | 'type'>[];
  media?: Pick<
    Media,
    | 'id'
    | 'status'
    | 'status4k'
    | 'serviceId'
    | 'serviceId4k'
    | 'externalServiceId'
    | 'externalServiceId4k'
  >;
  buttonSize?: 'sm' | 'md';
  className?: string;
  compact?: boolean;
  onReview?: () => void;
}

const BoostButton = ({
  requests = [],
  media,
  buttonSize,
  className,
  compact = false,
  onReview,
}: BoostButtonProps) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const { addToast } = useToasts();
  const [updating, setUpdating] = useState(false);
  const [selection, setSelection] = useState<{
    requestId: number;
    isSuperBoost: boolean;
  }>();
  const canReview = !!onReview && hasPermission(Permission.MANAGE_REQUESTS);
  const { data: boosts, mutate } = useSWR<RequestBoostResponse[]>(
    user && media && requests.length > 0
      ? `/api/v1/request/boost?mediaId=${media.id}`
      : null
  );

  if (!user || !media || !boosts) {
    return null;
  }

  const update = async (url: string, isSuperBoost: boolean, review = false) => {
    setUpdating(true);
    try {
      const { data: boost } = await axios.post<RequestBoostResponse>(url, {
        isSuperBoost,
      });
      await mutate(
        (current = []) => [
          ...current.filter((entry) => entry.id !== boost.id),
          boost,
        ],
        { revalidate: false }
      );
      if (review) onReview?.();
    } catch {
      addToast(intl.formatMessage(messages.updateError), {
        appearance: 'error',
      });
      await mutate();
    } finally {
      setUpdating(false);
    }
  };

  const labelClassName = compact ? 'sr-only sm:not-sr-only' : undefined;

  const controls = [false, true].map((is4k) => {
    const editionRequests = requests.filter((entry) => entry.is4k === is4k);
    if (editionRequests.length === 0) return null;

    const boost = boosts.find((entry) => entry.is4k === is4k);
    const request = editionRequests.find((entry) =>
      canBoostRequest(entry, media)
    );
    const submitOptions = request
      ? boostButtons.filter(
          ({ isSuperBoost, permission }) =>
            (!boost || (isSuperBoost && boost.canUpgrade)) &&
            hasBoostPermission(user, permission, request.type, is4k)
        )
      : [];
    const selectedOption =
      request && selection?.requestId === request.id
        ? submitOptions.find(
            (option) => option.isSuperBoost === selection.isSuperBoost
          )
        : undefined;
    const reviewRequest =
      canReview && boost
        ? editionRequests.find((entry) => entry.id === boost.requestId)
        : undefined;
    const reviewActions =
      boost && reviewRequest
        ? boostReviewActions[boost.status].filter(
            (action) => action !== 'retry' || !boost.waitingForItem
          )
        : [];
    if (!boost && submitOptions.length === 0) return null;

    const label = (isSuperBoost: boolean) => {
      const name = intl.formatMessage(
        isSuperBoost ? messages.superBoost : messages.boost
      );
      return is4k ? intl.formatMessage(messages.edition4k, { name }) : name;
    };
    const status =
      boost &&
      ((boost.status === RequestBoostStatus.PENDING ||
        boost.status === RequestBoostStatus.APPROVED) &&
      boost.waitingForItem
        ? messages.waitingForItem
        : statusMessages[boost.status]);

    return (
      <div
        className="flex min-w-0 grow flex-wrap items-center gap-2"
        key={String(is4k)}
      >
        {boost && status && (
          <Badge className="max-w-full !whitespace-normal">
            {intl.formatMessage(messages.boostStatus, {
              name: label(boost.isSuperBoost),
              status: intl.formatMessage(status),
            })}
          </Badge>
        )}
        {request && submitOptions.length > 0 && (
          <div className="flex grow gap-2">
            {submitOptions.map(
              ({ isSuperBoost, buttonType, Icon, permission }) => (
                <Button
                  key={permission}
                  type="button"
                  buttonType={buttonType}
                  buttonSize={buttonSize}
                  className="grow"
                  disabled={updating}
                  onClick={() =>
                    setSelection({ requestId: request.id, isSuperBoost })
                  }
                >
                  <Icon aria-hidden="true" />
                  <span className={labelClassName}>{label(isSuperBoost)}</span>
                </Button>
              )
            )}
          </div>
        )}
        {request && selectedOption && (
          <Transition as={Fragment} appear show>
            <Modal
              title={label(selectedOption.isSuperBoost)}
              okText={label(selectedOption.isSuperBoost)}
              okButtonType={selectedOption.buttonType}
              okDisabled={updating}
              onCancel={() => setSelection(undefined)}
              onOk={() => {
                setSelection(undefined);
                void update(
                  `/api/v1/request/${request.id}/boost`,
                  selectedOption.isSuperBoost
                );
              }}
            >
              <Alert
                type="info"
                title={intl.formatMessage(
                  !getBoostTarget(media, is4k)
                    ? messages.waitingForItemNotice
                    : hasBoostPermission(
                          user,
                          selectedOption.autoApprovePermission,
                          request.type,
                          is4k
                        )
                      ? messages.autoApproveNotice
                      : messages.pendingApprovalNotice,
                  { name: label(selectedOption.isSuperBoost) }
                )}
              />
            </Modal>
          </Transition>
        )}
        {boost && reviewActions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {reviewActions.map((action) => (
              <Button
                key={action}
                type="button"
                buttonType={reviewButtons[action].buttonType}
                buttonSize="sm"
                disabled={
                  updating ||
                  (action === 'approve' &&
                    (boost.waitingForItem ||
                      !reviewRequest ||
                      !canBoostRequest(reviewRequest, media)))
                }
                onClick={() =>
                  update(
                    `/api/v1/request/boost/${boost.id}/${action}`,
                    boost.isSuperBoost,
                    true
                  )
                }
              >
                {intl.formatMessage(reviewButtons[action].label)}
              </Button>
            ))}
          </div>
        )}
      </div>
    );
  });

  return controls.some(Boolean) ? (
    <div className={twMerge('flex flex-wrap gap-2', className)}>{controls}</div>
  ) : null;
};

export default BoostButton;
