import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { MediaType, RequestBoostStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { RequestBoost } from '@server/entity/RequestBoost';
import { getBoostTarget } from '@server/lib/boostEligibility';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mediaKey, mediaLock } from '@server/utils/requestLock';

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

      const label = boost.isSuperBoost ? 'super-boosted' : 'boosted';
      const settings = getSettings();
      let result = RequestBoostStatus.APPLIED;
      try {
        if (boost.media.mediaType === MediaType.MOVIE) {
          const server = settings.radarr.find(
            ({ id }) => id === target.serviceId
          );
          if (!server)
            throw new Error('The linked Radarr instance is unavailable.');
          const api = new RadarrAPI({
            url: RadarrAPI.buildUrl(server, '/api/v3'),
            apiKey: server.apiKey,
          });
          await api.addMovieTag(
            target.externalServiceId,
            boost.media.tmdbId,
            label
          );
        } else {
          const server = settings.sonarr.find(
            ({ id }) => id === target.serviceId
          );
          if (!server)
            throw new Error('The linked Sonarr instance is unavailable.');
          const api = new SonarrAPI({
            url: SonarrAPI.buildUrl(server, '/api/v3'),
            apiKey: server.apiKey,
          });
          await api.addSeriesTag(
            target.externalServiceId,
            boost.media.tvdbId,
            label
          );
        }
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
