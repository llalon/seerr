import { RequestBoostStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import { RequestBoost } from '@server/entity/RequestBoost';
import type {
  RequestBoostBody,
  RequestBoostResponse,
  RequestBoostReviewBody,
} from '@server/interfaces/api/requestInterfaces';
import {
  boostStatusUpdates,
  canBoostRequest,
  canSubmitBoost,
  getBoostTarget,
} from '@server/lib/boostEligibility';
import { Permission } from '@server/lib/permissions';
import { removeRequestBoostTags } from '@server/lib/requestBoostTags';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import requestLock, {
  mediaKey,
  mediaLock,
  requestKey,
} from '@server/utils/requestLock';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';

const requestBoostRoutes = Router();
const boostRelations = {
  media: true,
  request: true,
  requestedBy: true,
} as const;

function summarizeBoost(
  boost: RequestBoost,
  showPayer = false
): RequestBoostResponse {
  return {
    id: boost.id,
    requestId: boost.request.id,
    is4k: boost.is4k,
    isSuperBoost: boost.isSuperBoost,
    status: boost.status,
    waitingForItem: !getBoostTarget(boost.media, boost.is4k),
    canUpgrade: !boost.isSuperBoost,
    ...(showPayer && boost.requestedBy
      ? { requestedById: boost.requestedBy.id }
      : {}),
  };
}

requestBoostRoutes.get('/boost', async (req, res, next) => {
  const mediaId = Number(req.query.mediaId);
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0) {
    return next({ status: 400, message: 'A valid media ID is required.' });
  }

  if (!req.user) {
    return next({ status: 403, message: 'You must be signed in.' });
  }

  const boosts = await getRepository(RequestBoost).find({
    where: { media: { id: mediaId } },
    relations: boostRelations,
    loadEagerRelations: false,
  });
  return res.json(
    boosts.map((boost) =>
      summarizeBoost(boost, req.user?.hasPermission(Permission.MANAGE_REQUESTS))
    )
  );
});

requestBoostRoutes.post<
  { requestId: string },
  RequestBoostResponse,
  RequestBoostBody
>('/:requestId/boost', async (req, res, next) => {
  const requestId = Number(req.params.requestId);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    return next({ status: 400, message: 'A valid request ID is required.' });
  }
  const user = req.user;
  if (!user) {
    return next({ status: 403, message: 'You must be signed in.' });
  }
  if (typeof req.body?.isSuperBoost !== 'boolean') {
    return next({ status: 400, message: 'isSuperBoost must be a boolean.' });
  }
  const { isSuperBoost } = req.body;
  const requests = getRepository(MediaRequest);
  const boosts = getRepository(RequestBoost);

  return requestLock.dispatch(requestKey(requestId), async () => {
    const request = await requests.findOne({ where: { id: requestId } });
    if (!request) {
      return next({ status: 404, message: 'Request not found.' });
    }
    if (
      !user.hasBoostPermission(
        isSuperBoost ? 'superBoost' : 'boost',
        request.type,
        request.is4k
      )
    ) {
      return next({
        status: 403,
        message: 'You do not have permission to boost this request.',
      });
    }

    return mediaLock.dispatch(
      mediaKey(request.type, request.media.tmdbId),
      async () => {
        const currentRequest = await requests.findOneBy({
          id: requestId,
        });
        if (!currentRequest) {
          return next({ status: 404, message: 'Request not found.' });
        }
        const { media, is4k } = currentRequest;
        if (!canBoostRequest(currentRequest, media)) {
          return next({
            status: 409,
            message:
              'Only approved requests for unavailable media or completed requests for partially available series can be boosted.',
          });
        }

        const autoApprove =
          !!getBoostTarget(media, is4k) &&
          user.hasBoostPermission(
            isSuperBoost ? 'autoApproveSuperBoost' : 'autoApproveBoost',
            request.type,
            is4k
          );
        const review = {
          status: autoApprove
            ? RequestBoostStatus.APPROVED
            : RequestBoostStatus.PENDING,
          reviewedBy: autoApprove ? user : null,
          reviewedAt: autoApprove ? new Date() : null,
        };
        const findBoost = () =>
          boosts.findOne({
            where: { media: { id: media.id }, is4k },
            loadEagerRelations: false,
          });
        const existing = await findBoost();
        if (!canSubmitBoost(isSuperBoost, existing)) {
          return next({
            status: 409,
            message: 'A boost already exists for this title and quality.',
          });
        }
        const boost = existing ?? new RequestBoost({ is4k });
        Object.assign(boost, {
          media,
          request: currentRequest,
          requestedBy: user,
          isSuperBoost,
          pointsAttemptId: randomUUID(),
          ...review,
        });
        try {
          await boosts.save(boost);
        } catch (error) {
          if (!existing && (await findBoost())) {
            return next({
              status: 409,
              message: 'A boost already exists for this title and quality.',
            });
          }
          throw error;
        }
        return res
          .status(existing ? 200 : 201)
          .json(
            summarizeBoost(
              boost,
              req.user?.hasPermission(Permission.MANAGE_REQUESTS)
            )
          );
      }
    );
  });
});

requestBoostRoutes.put<
  { boostId: string },
  RequestBoostResponse,
  RequestBoostReviewBody
>(
  '/boost/:boostId/status',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    const { status, isSuperBoost } = req.body ?? {};
    const boostId = Number(req.params.boostId);
    if (!Number.isSafeInteger(boostId) || boostId <= 0) {
      return next({ status: 400, message: 'A valid boost ID is required.' });
    }
    if (
      (status !== RequestBoostStatus.APPROVED &&
        status !== RequestBoostStatus.DECLINED) ||
      typeof isSuperBoost !== 'boolean'
    ) {
      return next({
        status: 400,
        message:
          'An approved or declined status and a boost type are required.',
      });
    }
    const boosts = getRepository(RequestBoost);
    const entry = await boosts.findOne({
      where: { id: boostId },
      relations: { media: true },
      loadEagerRelations: false,
    });
    if (!entry) {
      return next({ status: 404, message: 'Boost not found.' });
    }
    return mediaLock.dispatch(
      mediaKey(entry.media.mediaType, entry.media.tmdbId),
      async () => {
        const boost = await boosts.findOne({
          where: { id: boostId },
          relations: boostRelations,
          loadEagerRelations: false,
        });
        if (!boost) return next({ status: 404, message: 'Boost not found.' });

        if (
          boost.isSuperBoost !== isSuperBoost ||
          !boostStatusUpdates[boost.status].includes(status)
        ) {
          return res.json(
            summarizeBoost(
              boost,
              req.user?.hasPermission(Permission.MANAGE_REQUESTS)
            )
          );
        }
        if (
          status === RequestBoostStatus.APPROVED &&
          (!getBoostTarget(boost.media, boost.is4k) ||
            !canBoostRequest(boost.request, boost.media))
        ) {
          return res.json(
            summarizeBoost(
              boost,
              req.user?.hasPermission(Permission.MANAGE_REQUESTS)
            )
          );
        }

        // As with a normal request retry, record the manager performing the action.
        boost.reviewedBy = req.user ?? null;
        boost.reviewedAt = new Date();
        boost.status = status;
        await boosts.save(boost);
        return res.json(
          summarizeBoost(
            boost,
            req.user?.hasPermission(Permission.MANAGE_REQUESTS)
          )
        );
      }
    );
  }
);

requestBoostRoutes.delete(
  '/boost/:boostId',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    const boostId = Number(req.params.boostId);
    const { type } = req.query;
    if (!Number.isSafeInteger(boostId) || boostId <= 0) {
      return next({ status: 400, message: 'A valid boost ID is required.' });
    }
    if (type !== 'boost' && type !== 'superBoost') {
      return next({ status: 400, message: 'A valid boost type is required.' });
    }

    const boosts = getRepository(RequestBoost);
    const findBoost = () =>
      boosts.findOne({
        where: { id: boostId },
        relations: { media: true },
        loadEagerRelations: false,
      });
    const entry = await findBoost();
    if (!entry) return next({ status: 404, message: 'Boost not found.' });

    return mediaLock.dispatch(
      mediaKey(entry.media.mediaType, entry.media.tmdbId),
      async () => {
        const boost = await findBoost();
        if (!boost) return next({ status: 404, message: 'Boost not found.' });
        if (boost.isSuperBoost !== (type === 'superBoost')) {
          return next({ status: 409, message: 'The boost type has changed.' });
        }
        try {
          await removeRequestBoostTags(boost);
        } catch (error) {
          logger.warn('Failed to remove request boost tags', {
            label: 'Request Boost',
            boostId,
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
          return next({
            status: 502,
            message: 'Could not remove the boost tag from Radarr or Sonarr.',
          });
        }
        await boosts.remove(boost);
        return res.status(204).send();
      }
    );
  }
);

export default requestBoostRoutes;
