import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { MediaType, RequestBoostStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { RequestBoost } from '@server/entity/RequestBoost';
import { getBoostTarget } from '@server/lib/boostEligibility';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mediaKey, mediaLock } from '@server/utils/requestLock';
import { isAxiosError } from 'axios';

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

  try {
    await updateBoostTags(boost, target, { remove: labels });
  } catch (error) {
    // A missing item has no tags left to remove. Other failures leave the boost retryable.
    const cause = error instanceof Error ? error.cause : undefined;
    if (!isAxiosError(cause) || cause.response?.status !== 404) throw error;
  }
}

export async function applyRequestBoost(id: number): Promise<void> {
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
        relations: { media: true },
        loadEagerRelations: false,
      });
      if (!boost || boost.isSuperBoost !== entry.isSuperBoost) return;
      const target = getBoostTarget(boost.media, boost.is4k);
      if (!target) return;

      let result = RequestBoostStatus.APPLIED;
      try {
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
        { status: result, ...target }
      );
    }
  );
}
