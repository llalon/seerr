import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import PointsBalance from '@app/components/Points/PointsBalance';
import PointsCost from '@app/components/Points/PointsCost';
import { revalidatePoints } from '@app/hooks/usePoints';
import useRequestBoosts from '@app/hooks/useRequestBoosts';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { BoltIcon, RocketLaunchIcon } from '@heroicons/react/24/solid';
import { RequestBoostStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type {
  RequestBoostBody,
  RequestBoostResponse,
  RequestBoostReviewBody,
} from '@server/interfaces/api/requestInterfaces';
import type { BoostReviewStatus } from '@server/lib/boostEligibility';
import {
  boostStatusUpdates,
  canBoostRequest,
  canSubmitBoost,
  getBoostTarget,
} from '@server/lib/boostEligibility';
import axios from 'axios';
import { Fragment, useState } from 'react';
import { useIntl } from 'react-intl';
import { twMerge } from 'tailwind-merge';
import { formatBoostName } from './messages';

const messages = defineMessages('components.BoostButton', {
  autoApproveNotice: '{name} will be approved automatically.',
  pendingApprovalNotice: '{name} will need approval from a request manager.',
  waitingForItemNotice:
    'A request manager can approve {name} once the item is linked in Radarr or Sonarr.',
  updateError: 'Could not update this boost. Try again.',
  approveBoost: 'Approve Boost',
  declineBoost: 'Decline Boost',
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
  [RequestBoostStatus.APPROVED]: {
    label: messages.approveBoost,
    buttonType: 'success',
  },
  [RequestBoostStatus.DECLINED]: {
    label: messages.declineBoost,
    buttonType: 'danger',
  },
} as const;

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
  const { user, hasPermission, hasBoostPermission } = useUser();
  const { addToast } = useToasts();
  const [updating, setUpdating] = useState(false);
  const [selection, setSelection] = useState<{
    requestId: number;
    isSuperBoost: boolean;
  }>();
  const canReview = !!onReview && hasPermission(Permission.MANAGE_REQUESTS);
  const { data: boosts, mutate } = useRequestBoosts(
    user && requests.length > 0 ? media?.id : undefined
  );

  if (!user || !media || !boosts) {
    return null;
  }

  const update = async (
    url: string,
    isSuperBoost: boolean,
    status?: BoostReviewStatus
  ) => {
    setUpdating(true);
    try {
      const body: RequestBoostBody | RequestBoostReviewBody =
        status === undefined ? { isSuperBoost } : { isSuperBoost, status };
      const { data: boost } =
        status === undefined
          ? await axios.post<RequestBoostResponse>(url, body)
          : await axios.put<RequestBoostResponse>(url, body);
      await mutate(
        (current = []) => [
          ...current.filter((entry) => entry.id !== boost.id),
          boost,
        ],
        { revalidate: false }
      );
      revalidatePoints();
      if (status !== undefined) onReview?.();
    } catch (error) {
      const response = axios.isAxiosError<{
        message?: unknown;
        error?: unknown;
      }>(error)
        ? error.response
        : undefined;
      const message = response?.data?.message ?? response?.data?.error;
      const rejected =
        response && response.status >= 400 && response.status < 500;
      addToast(
        rejected && typeof message === 'string' && message.trim()
          ? message
          : intl.formatMessage(messages.updateError),
        {
          appearance: 'error',
        }
      );
      await mutate().catch(() => undefined);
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
            canSubmitBoost(isSuperBoost, boost) &&
            hasBoostPermission(permission, request.type, is4k)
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
    const reviewStatuses =
      boost && reviewRequest ? boostStatusUpdates[boost.status] : [];
    if (submitOptions.length === 0 && reviewStatuses.length === 0) return null;

    const label = (isSuperBoost: boolean) =>
      formatBoostName(intl, isSuperBoost, is4k);

    return (
      <div
        className="flex min-w-0 grow flex-wrap items-center gap-2"
        key={String(is4k)}
      >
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
                          selectedOption.autoApprovePermission,
                          request.type,
                          is4k
                        )
                      ? messages.autoApproveNotice
                      : messages.pendingApprovalNotice,
                  { name: label(selectedOption.isSuperBoost) }
                )}
              />
              <PointsCost
                replacingPending={
                  boost?.status === RequestBoostStatus.PENDING &&
                  selectedOption.isSuperBoost
                }
                type={
                  selectedOption.isSuperBoost ? 'superBoostCost' : 'boostCost'
                }
              />
            </Modal>
          </Transition>
        )}
        {boost && reviewRequest && reviewStatuses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {boost.requestedById && (
              <PointsBalance userId={boost.requestedById} />
            )}
            {reviewStatuses.map((reviewStatus) => (
              <Button
                key={reviewStatus}
                type="button"
                buttonType={reviewButtons[reviewStatus].buttonType}
                buttonSize="sm"
                disabled={
                  updating ||
                  (reviewStatus === RequestBoostStatus.APPROVED &&
                    (boost.waitingForItem ||
                      !canBoostRequest(reviewRequest, media)))
                }
                onClick={() =>
                  update(
                    `/api/v1/request/boost/${boost.id}/status`,
                    boost.isSuperBoost,
                    reviewStatus
                  )
                }
              >
                {intl.formatMessage(reviewButtons[reviewStatus].label)}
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
