import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { MediaType, RequestBoostStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { RequestBoost } from '@server/entity/RequestBoost';
import { canBoostRequest, getBoostTarget } from '@server/lib/boostEligibility';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mediaKey, mediaLock } from '@server/utils/requestLock';

type BoostTarget = NonNullable<ReturnType<typeof getBoostTarget>>;

const boostLabel = (isSuperBoost: boolean) =>
  isSuperBoost ? 'super-boosted' : 'boosted';

async function updateBoostTags(
  boost: RequestBoost,
  target: BoostTarget,
  change: { add: string } | { remove: string[] }
): Promise<void> {
  const settings = getSettings();
  const { serviceId, externalServiceId } = target;
  if (boost.media.mediaType === MediaType.MOVIE) {
    const server = settings.radarr.find(({ id }) => id === serviceId);
    if (!server) throw new Error('The linked Radarr instance is unavailable.');
    const api = new RadarrAPI({
      url: RadarrAPI.buildUrl(server, '/api/v3'),
      apiKey: server.apiKey,
    });
    const { tmdbId } = boost.media;
    return 'add' in change
      ? api.addMovieTag(externalServiceId, tmdbId, change.add)
      : api.removeMovieTags(externalServiceId, tmdbId, change.remove);
  }

  const server = settings.sonarr.find(({ id }) => id === serviceId);
  if (!server) throw new Error('The linked Sonarr instance is unavailable.');
  const api = new SonarrAPI({
    url: SonarrAPI.buildUrl(server, '/api/v3'),
    apiKey: server.apiKey,
  });
  const { tvdbId } = boost.media;
  return 'add' in change
    ? api.addSeriesTag(externalServiceId, tvdbId, change.add)
    : api.removeSeriesTags(externalServiceId, tvdbId, change.remove);
}

function getRemovalTarget(boost: RequestBoost): BoostTarget | undefined {
  const { serviceId, externalServiceId } = boost;
  if (serviceId != null && externalServiceId != null) {
    return { serviceId, externalServiceId };
  }
  if (boost.status === RequestBoostStatus.APPROVED) {
    return getBoostTarget(boost.media, boost.is4k);
  }
}

// The caller holds the media lock used by the approval worker.
export async function removeRequestBoostTags(
  boost: RequestBoost
): Promise<void> {
  const target = getRemovalTarget(boost);
  if (!target) return;

  // A Super Boost upgrade may have left the original Boost tag on the item.
  let labels = boost.isSuperBoost
    ? [boostLabel(true), boostLabel(false)]
    : [boostLabel(false)];
  const otherEdition = await getRepository(RequestBoost).findOne({
    where: { media: { id: boost.media.id }, is4k: !boost.is4k },
    relations: { media: true },
    loadEagerRelations: false,
  });
  if (otherEdition) {
    const otherTarget = getRemovalTarget(otherEdition);
    if (
      otherTarget?.serviceId === target.serviceId &&
      otherTarget.externalServiceId === target.externalServiceId
    ) {
      labels = labels.filter(
        (label) => label !== boostLabel(otherEdition.isSuperBoost)
      );
    }
  }
  if (!labels.length) return;

  await updateBoostTags(boost, target, { remove: labels });
}

// Recover approvals whose asynchronous dispatch was interrupted using the
// existing Radarr and Sonarr scans rather than a separate job.
export async function reconcileApprovedRequestBoosts(
  mediaType: MediaType,
  scannedServiceIds: ReadonlySet<number>
): Promise<void> {
  if (!scannedServiceIds.size) return;

  const boosts = await getRepository(RequestBoost).find({
    where: { status: RequestBoostStatus.APPROVED, media: { mediaType } },
    relations: { media: true },
    loadEagerRelations: false,
  });

  for (const boost of boosts) {
    const target = getBoostTarget(boost.media, boost.is4k);
    if (!target || !scannedServiceIds.has(target.serviceId)) continue;

    try {
      await applyRequestBoost(boost.id, scannedServiceIds);
    } catch (error) {
      logger.error('Could not reconcile the approved boost', {
        label: 'Request Boost',
        boostId: boost.id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

export async function applyRequestBoost(
  id: number,
  scannedServiceIds?: ReadonlySet<number>
): Promise<void> {
  const boosts = getRepository(RequestBoost);
  const entry = await boosts.findOne({
    where: { id, status: RequestBoostStatus.APPROVED },
    relations: { media: true },
    loadEagerRelations: false,
  });
  if (!entry) return;
  return mediaLock.dispatch(
    mediaKey(entry.media.mediaType, entry.media.tmdbId),
    async () => {
      const boost = await boosts.findOne({
        where: { id, status: RequestBoostStatus.APPROVED },
        relations: { media: true, request: true },
        loadEagerRelations: false,
      });
      if (!boost || boost.isSuperBoost !== entry.isSuperBoost) return;
      const target = getBoostTarget(boost.media, boost.is4k);
      // The linked item may have changed while waiting for the media lock.
      if (
        scannedServiceIds &&
        (!target || !scannedServiceIds.has(target.serviceId))
      ) {
        return;
      }

      let result = RequestBoostStatus.APPLIED;
      let attemptedTarget: BoostTarget | undefined;
      try {
        if (!target || !canBoostRequest(boost.request, boost.media)) {
          throw new Error('The request is no longer eligible for a boost.');
        }
        // Keep the previous cleanup target if eligibility changed before dispatch.
        // Once an external write is attempted, retain its target even if confirmation fails.
        attemptedTarget = target;
        await updateBoostTags(boost, target, {
          add: boostLabel(boost.isSuperBoost),
        });
      } catch (error) {
        logger.warn('Failed to apply request boost tag', {
          label: 'Request Boost',
          boostId: boost.id,
          errorMessage: error.message,
        });
        result = RequestBoostStatus.FAILED;
      }
      await boosts.update(
        {
          id: boost.id,
          status: RequestBoostStatus.APPROVED,
          isSuperBoost: boost.isSuperBoost,
        },
        { status: result, ...attemptedTarget }
      );
    }
  );
}
