import type { MediaType, RequestBoostStatus } from '@server/constants/media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { BoostReviewStatus } from '@server/lib/boostEligibility';
import type { NonFunctionProperties, PaginatedResponse } from './common';

export interface RequestResultsResponse extends PaginatedResponse {
  results: (NonFunctionProperties<MediaRequest> & {
    profileName?: string;
    canRemove?: boolean;
  })[];
  serviceErrors: {
    radarr: { id: number; name: string }[];
    sonarr: { id: number; name: string }[];
  };
}

export type MediaRequestBody = {
  mediaType: MediaType;
  mediaId: number;
  tvdbId?: number;
  seasons?: number[] | 'all';
  is4k?: boolean;
  serverId?: number;
  profileId?: number;
  profileName?: string;
  rootFolder?: string;
  languageProfileId?: number;
  userId?: number;
  tags?: number[];
  ignoreQuota?: boolean;
};

export interface RequestBoostBody {
  isSuperBoost: boolean;
}

export interface RequestBoostReviewBody extends RequestBoostBody {
  status: BoostReviewStatus;
}

export interface RequestBoostResponse {
  id: number;
  requestId: number;
  is4k: boolean;
  isSuperBoost: boolean;
  status: RequestBoostStatus;
  waitingForItem: boolean;
  canUpgrade: boolean;
  requestedById?: number;
}
