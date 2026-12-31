import {
  MediaRequestStatus,
  MediaStatus,
  RequestBoostStatus,
} from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { RequestBoost } from '@server/entity/RequestBoost';

export type BoostReviewStatus =
  | RequestBoostStatus.APPROVED
  | RequestBoostStatus.DECLINED;

export const boostStatusUpdates: Record<
  RequestBoostStatus,
  readonly BoostReviewStatus[]
> = {
  [RequestBoostStatus.PENDING]: [
    RequestBoostStatus.APPROVED,
    RequestBoostStatus.DECLINED,
  ],
  [RequestBoostStatus.APPROVED]: [],
  [RequestBoostStatus.DECLINED]: [],
  [RequestBoostStatus.APPLIED]: [],
  [RequestBoostStatus.FAILED]: [RequestBoostStatus.APPROVED],
};

export function getBoostTarget(
  media: Pick<
    Media,
    'serviceId' | 'serviceId4k' | 'externalServiceId' | 'externalServiceId4k'
  >,
  is4k: boolean
) {
  const serviceId = is4k ? media.serviceId4k : media.serviceId;
  const externalServiceId = is4k
    ? media.externalServiceId4k
    : media.externalServiceId;
  return serviceId == null || externalServiceId == null
    ? undefined
    : { serviceId, externalServiceId };
}

export function canBoostRequest(
  request: Pick<MediaRequest, 'is4k' | 'status'>,
  media: Pick<Media, 'status' | 'status4k'>
): boolean {
  const status = request.is4k ? media.status4k : media.status;

  // A TV request may be completed before the entire series is available.
  if (request.status === MediaRequestStatus.COMPLETED) {
    return status === MediaStatus.PARTIALLY_AVAILABLE;
  }

  return (
    request.status === MediaRequestStatus.APPROVED &&
    status !== MediaStatus.AVAILABLE &&
    status !== MediaStatus.BLOCKLISTED
  );
}

export function canSubmitBoost(
  isSuperBoost: boolean,
  existing?: Pick<RequestBoost, 'status' | 'isSuperBoost'> | null
): boolean {
  // A declined request does not block a new submission, just like media requests.
  return (
    !existing ||
    existing.status === RequestBoostStatus.DECLINED ||
    (isSuperBoost && !existing.isSuperBoost)
  );
}
