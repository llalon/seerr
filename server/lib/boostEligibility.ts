import {
  MediaRequestStatus,
  MediaStatus,
  RequestBoostStatus,
} from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';

export const boostDecisions = ['approve', 'decline', 'retry'] as const;
export type BoostDecision = (typeof boostDecisions)[number];

export const boostReviewActions: Record<
  RequestBoostStatus,
  readonly BoostDecision[]
> = {
  [RequestBoostStatus.PENDING]: ['approve', 'decline'],
  [RequestBoostStatus.APPROVED]: ['retry'],
  [RequestBoostStatus.DECLINED]: [],
  [RequestBoostStatus.APPLIED]: [],
  [RequestBoostStatus.FAILED]: ['retry'],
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
  return (
    (request.status === MediaRequestStatus.PENDING ||
      request.status === MediaRequestStatus.APPROVED) &&
    status !== MediaStatus.AVAILABLE &&
    status !== MediaStatus.BLOCKLISTED
  );
}
