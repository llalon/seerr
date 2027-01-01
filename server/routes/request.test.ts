import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import RadarrAPI from '@server/api/servarr/radarr';
import type { AddSeriesOptions } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import Tvdb from '@server/api/tvdb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
  RequestBoostStatus,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import OverrideRule from '@server/entity/OverrideRule';
import { RequestBoost } from '@server/entity/RequestBoost';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { BoostPermission } from '@server/lib/boostPermissions';
import notificationManager, { Notification } from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { MetadataProviderType, getSettings } from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import {
  assertNoCredentials,
  seedUserSettings,
} from '@server/test/userSettings';
import axios from 'axios';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import requestRoutes from './request';

const sendNotificationMock = mock.method(
  MediaRequest,
  'sendNotification',
  async () => undefined
).mock;

const managerSendNotificationMock = mock.method(
  notificationManager,
  'sendNotification',
  () => undefined
).mock;

const getMovieImpl: (args: {
  movieId: number;
  language?: string;
}) => Promise<TmdbMovieDetails> = async ({ movieId }) => fakeTmdbMovie(movieId);

Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
  get() {
    return async (args: { movieId: number; language?: string }) =>
      getMovieImpl(args);
  },
  set() {},
  configurable: true,
});

const defaultGetTvShow = async ({ tvId }: { tvId: number }) =>
  fakeTmdbShow(tvId);

let getTvShowImpl: (args: {
  tvId: number;
  language?: string;
}) => Promise<TmdbTvDetails> = defaultGetTvShow;

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  get() {
    return async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args);
  },
  set() {},
  configurable: true,
});

function fakeTmdbMovie(tmdbId: number): TmdbMovieDetails {
  return {
    id: tmdbId,
    genres: [],
    original_language: 'en',
    keywords: { keywords: [] },
    external_ids: {},
  } as unknown as TmdbMovieDetails;
}

const EMPTY_SEASON = 6;
const OTHER_EMPTY_SEASON = 7;

function fakeTmdbShow(
  tmdbId: number,
  keywordIds: number[] = []
): TmdbTvDetails {
  return {
    id: tmdbId,
    genres: [],
    original_language: 'en',
    keywords: {
      results: keywordIds.map((id) => ({ id, name: `keyword-${id}` })),
    },
    external_ids: {},
    seasons: [
      ...[1, 2, 3, 4, 5].map((season_number) => ({
        season_number,
        episode_count: 10,
      })),
      { season_number: EMPTY_SEASON, episode_count: 0 },
      { season_number: OTHER_EMPTY_SEASON, episode_count: 0 },
    ],
  } as unknown as TmdbTvDetails;
}

function configureRadarr(overrides: Partial<RadarrSettings>[]): void {
  const settings = getSettings();
  settings.radarr = overrides.map((o, i) => ({
    id: i,
    name: `Radarr ${i}`,
    hostname: 'localhost',
    port: 7878,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeDirectory: '/movies',
    is4k: false,
    minimumAvailability: 'released',
    tags: [],
    isDefault: i === 0,
    syncEnabled: true,
    preventSearch: false,
    externalUrl: '',
    ...o,
  })) as RadarrSettings[];
}

function configureSonarr(overrides: Partial<SonarrSettings>[]): void {
  const settings = getSettings();
  settings.sonarr = overrides.map((o, i) => ({
    id: i,
    name: `Sonarr ${i}`,
    hostname: 'localhost',
    port: 8989,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeDirectory: '/tv',
    activeLanguageProfileId: 1,
    animeTags: [],
    is4k: false,
    enableSeasonFolders: true,
    tags: [],
    isDefault: i === 0,
    syncEnabled: true,
    preventSearch: false,
    externalUrl: '',
    ...o,
  })) as SonarrSettings[];
}

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/request', requestRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

before(async () => {
  app = createApp();
});

beforeEach(() => {
  sendNotificationMock.resetCalls();
  managerSendNotificationMock.resetCalls();
  // Settings are a process-wide singleton that would leak servers between tests
  getSettings().radarr = [];
  getSettings().sonarr = [];
  getTvShowImpl = defaultGetTvShow;
});

setupTestDb();

async function loginAs(email: string, password: string) {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent.post('/auth/local').send({ email, password });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

async function seedRequest(
  status = MediaRequestStatus.PENDING,
  overrides: Partial<MediaRequest> = {}
) {
  const userRepo = getRepository(User);
  const mediaRepo = getRepository(Media);
  const requestRepo = getRepository(MediaRequest);

  const requestedBy = await userRepo.findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });

  const media = await mediaRepo.save(
    new Media({
      mediaType: MediaType.MOVIE,
      tmdbId: 12345,
      status: MediaStatus.UNKNOWN,
      status4k: MediaStatus.UNKNOWN,
    })
  );

  const created = await requestRepo.save(
    new MediaRequest({
      type: MediaType.MOVIE,
      status,
      media,
      requestedBy,
      is4k: false,
      updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      ...overrides,
    })
  );

  return requestRepo.findOneOrFail({
    where: { id: created.id },
    relations: { requestedBy: true, modifiedBy: true, media: true },
  });
}

async function seedPendingTvRequest(
  status = MediaRequestStatus.PENDING,
  overrides: Partial<MediaRequest> = {}
) {
  const userRepo = getRepository(User);
  const mediaRepo = getRepository(Media);
  const requestRepo = getRepository(MediaRequest);

  const requestedBy = await userRepo.findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });

  const media = await mediaRepo.save(
    new Media({
      mediaType: MediaType.TV,
      tmdbId: 67890,
      status: MediaStatus.UNKNOWN,
      status4k: MediaStatus.UNKNOWN,
    })
  );

  const created = await requestRepo.save(
    new MediaRequest({
      type: MediaType.TV,
      status,
      media,
      requestedBy,
      is4k: false,
      seasons: [new SeasonRequest({ seasonNumber: 1, status })],
      updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      ...overrides,
    })
  );

  return requestRepo.findOneOrFail({
    where: { id: created.id },
    relations: {
      requestedBy: true,
      modifiedBy: true,
      media: true,
      seasons: true,
    },
  });
}

describe('DELETE /request/:requestId', () => {
  it('allows the owner to delete their own pending request', async () => {
    const mediaRequest = await seedRequest();

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 204);
  });

  it('allows an admin to delete any pending request', async () => {
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 204);
  });

  it('prevents a non-owner non-admin from deleting a pending request', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    // Create a request owned by admin, then try to delete as friend
    const owner = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 54321,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const mediaRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: owner,
        is4k: false,
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 401);
  });

  it('prevents the owner from deleting an approved request', async () => {
    const mediaRequest = await seedRequest(MediaRequestStatus.APPROVED);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 401);
  });

  it('returns 404 for a non-existent request', async () => {
    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete('/request/99999999');

    assert.strictEqual(res.status, 404);
  });

  it('deletes a request once when two deletes race', async () => {
    const repo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const results = await Promise.all([
      admin.delete(`/request/${mediaRequest.id}`),
      admin.delete(`/request/${mediaRequest.id}`),
    ]);

    assert.deepStrictEqual(results.map((r) => r.status).sort(), [204, 404]);
    assert.strictEqual(await repo.count({ where: { id: mediaRequest.id } }), 0);
  });
});

describe('PUT /request/:requestId (movie)', () => {
  it('persists server and root folder changes to the database', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      profileId: 7,
      rootFolder: '/updated/movies',
      tags: [1, 2],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, 3);
    assert.strictEqual(saved.profileId, 7);
    assert.strictEqual(saved.rootFolder, '/updated/movies');
  });

  it('clears stored overrides when the fields match the service defaults', async () => {
    configureRadarr([
      { id: 3, activeDirectory: '/movies', activeProfileId: 1, tags: [] },
    ]);

    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');

    await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      profileId: 7,
      rootFolder: '/updated/movies',
      tags: [1, 2],
    });

    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      profileId: 1,
      rootFolder: '/movies',
      tags: [],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.rootFolder, null);
    assert.strictEqual(saved.profileId, null);
    assert.strictEqual(saved.tags, null);
  });

  it('compares an edit without a serverId against the stored server', async () => {
    configureRadarr([
      { id: 1, activeDirectory: '/movies' },
      { id: 2, activeDirectory: '/other' },
    ]);

    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();
    await requestRepo.save(Object.assign(mediaRequest, { serverId: 2 }));

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      rootFolder: '/movies',
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, 2);
    assert.strictEqual(saved.rootFolder, '/movies');
  });

  it('checks rule coverage against the reassigned requester', async () => {
    configureRadarr([{ id: 1 }]);

    const admin = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 1,
        users: String(admin.id),
        rootFolder: '/rule',
      })
    );

    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 1,
      userId: admin.id,
      rootFolder: '/movies',
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.rootFolder, '/movies');
  });

  it('checks rule coverage against the server the edit selects', async () => {
    configureRadarr([{ id: 1 }, { id: 2 }]);
    await getRepository(OverrideRule).save(
      new OverrideRule({ radarrServiceId: 2, rootFolder: '/rule' })
    );

    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();
    await requestRepo.save(Object.assign(mediaRequest, { serverId: 1 }));

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 2,
      rootFolder: '/movies',
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.rootFolder, '/movies');
  });

  it('refuses to modify a request that is no longer pending', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest(MediaRequestStatus.APPROVED);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      rootFolder: '/updated/movies',
    });

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /pending/i);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, null);
    assert.strictEqual(saved.rootFolder, null);
  });
});

async function seedUser(
  email: string,
  fields: {
    movieQuotaLimit?: number;
    tvQuotaLimit?: number;
    tvQuotaDays?: number;
    permissions?: number;
  } = {}
) {
  const userRepo = getRepository(User);
  const user = await userRepo.findOneOrFail({ where: { email } });
  Object.assign(user, fields);

  return userRepo.save(user);
}

async function seedTvMedia(tmdbId: number) {
  const mediaRepo = getRepository(Media);

  return (
    (await mediaRepo.findOne({
      where: { tmdbId, mediaType: MediaType.TV },
    })) ??
    (await mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    ))
  );
}

async function seedMediaSeasons(
  tmdbId: number,
  seasons: { seasonNumber: number; status: MediaStatus }[]
) {
  const media = await seedTvMedia(tmdbId);
  media.seasons = seasons.map(
    ({ seasonNumber, status }) =>
      new Season({ seasonNumber, status, status4k: MediaStatus.UNKNOWN })
  );

  return getRepository(Media).save(media);
}

async function seedTvRequest(
  requestedBy: User,
  seasons: number[],
  { tmdbId = 67890, ignoreQuota = false, createdAt = new Date() } = {}
) {
  return getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.TV,
      status: MediaRequestStatus.PENDING,
      media: await seedTvMedia(tmdbId),
      requestedBy,
      is4k: false,
      ignoreQuota,
      createdAt,
      seasons: seasons.map(
        (seasonNumber) =>
          new SeasonRequest({
            seasonNumber,
            status: MediaRequestStatus.PENDING,
          })
      ),
    })
  );
}

describe('PUT /request/:requestId (tv)', () => {
  it('does not add a season held by another request', async () => {
    const requestRepo = getRepository(MediaRequest);

    const owner = await seedUser('admin@seerr.dev');
    const otherUser = await seedUser('demo@seerr.dev');

    const mediaRequest = await seedTvRequest(owner, [1, 2]);
    const otherRequest = await seedTvRequest(otherUser, [3]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );

    const otherSaved = await requestRepo.findOneOrFail({
      where: { id: otherRequest.id },
    });
    assert.deepStrictEqual(
      otherSaved.seasons.map((s) => s.seasonNumber),
      [3]
    );
  });

  it('clears stored overrides on a series edit when the fields match the service defaults', async () => {
    configureSonarr([{ id: 1 }]);

    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    await requestRepo.save(
      Object.assign(mediaRequest, {
        rootFolder: '/old',
        profileId: 7,
        languageProfileId: 3,
        tags: [5],
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1],
      serverId: 1,
      rootFolder: '/tv',
      profileId: 1,
      languageProfileId: 1,
      tags: [],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.rootFolder, null);
    assert.strictEqual(saved.profileId, null);
    assert.strictEqual(saved.languageProfileId, null);
    assert.strictEqual(saved.tags, null);
  });

  it('keeps the values sent on a series edit when the TMDB lookup fails', async () => {
    configureSonarr([{ id: 1, activeAnimeDirectory: '/anime' }]);
    getTvShowImpl = async () => {
      throw new Error('TMDB unavailable');
    };

    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1],
      serverId: 1,
      rootFolder: '/tv',
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.rootFolder, '/tv');
  });

  it('gives a season to only one of two concurrent edits', async () => {
    const requestRepo = getRepository(MediaRequest);

    const owner = await seedUser('admin@seerr.dev');
    const otherUser = await seedUser('demo@seerr.dev');

    const mediaRequest = await seedTvRequest(owner, [1]);
    const otherRequest = await seedTvRequest(otherUser, [3]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const friend = await loginAs('demo@seerr.dev', 'test1234');

    const [adminRes, friendRes] = await Promise.all([
      admin
        .put(`/request/${mediaRequest.id}`)
        .send({ mediaType: MediaType.TV, seasons: [1, 2] }),
      friend
        .put(`/request/${otherRequest.id}`)
        .send({ mediaType: MediaType.TV, seasons: [3, 2] }),
    ]);

    assert.strictEqual(adminRes.status, 200);
    assert.strictEqual(friendRes.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    const otherSaved = await requestRepo.findOneOrFail({
      where: { id: otherRequest.id },
    });

    const holders = [saved, otherSaved].filter((r) =>
      r.seasons.some((s) => s.seasonNumber === 2)
    );
    assert.strictEqual(holders.length, 1);

    assert.deepStrictEqual(
      [...saved.seasons, ...otherSaved.seasons]
        .map((s) => s.seasonNumber)
        .sort((a, b) => a - b),
      [1, 2, 3]
    );
  });
});

describe('PUT /request/:requestId (season availability)', () => {
  it('does not add a season the media already has', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 3]
    );
  });

  it('returns 202 when every requested season is already covered', async () => {
    const owner = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [2],
    });

    assert.strictEqual(res.status, 202);
  });

  it('does not add a season with no episodes on TMDB', async () => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, EMPTY_SEASON],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber),
      [1]
    );
  });

  it('returns 202 when the only requested season has no episodes', async () => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [EMPTY_SEASON],
    });

    assert.strictEqual(res.status, 202);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber),
      [1]
    );
  });

  it('leaves seasons on the request alone without fetching the show', async (t) => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1, 2, EMPTY_SEASON]);

    const realGetTvShow = getTvShowImpl;
    const fetchShow = t.mock.fn(async (): Promise<TmdbTvDetails> => {
      throw new Error('TMDB unavailable');
    });
    getTvShowImpl = fetchShow;
    t.after(() => {
      getTvShowImpl = realGetTvShow;
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, EMPTY_SEASON],
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(fetchShow.mock.callCount(), 0);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, EMPTY_SEASON]
    );
  });

  it('saves other changes to a request holding only a season with no episodes', async () => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });
    const mediaRequest = await seedTvRequest(requester, [EMPTY_SEASON]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [EMPTY_SEASON],
      serverId: 3,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber),
      [EMPTY_SEASON]
    );
    assert.strictEqual(saved.serverId, 3);
  });

  it('drops an added season with no episodes but keeps one already held', async () => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1, EMPTY_SEASON]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, EMPTY_SEASON, OTHER_EMPTY_SEASON],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2, EMPTY_SEASON]
    );
  });

  it('adds a season only the TVDB provider has', async (t) => {
    const requestRepo = getRepository(MediaRequest);
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1]);

    const { metadataSettings } = getSettings();
    metadataSettings.tv = MetadataProviderType.TVDB;
    t.after(() => {
      metadataSettings.tv = MetadataProviderType.TMDB;
    });
    t.mock.method(Tvdb, 'getInstance', async () => ({
      getTvShow: async () => ({
        seasons: [
          { season_number: 1, episode_count: 10 },
          { season_number: 8, episode_count: 10 },
        ],
      }),
    }));

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 8],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 8]
    );
  });

  it('keeps the seasons it already holds once they are available', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 1, status: MediaStatus.AVAILABLE },
      { seasonNumber: 2, status: MediaStatus.PROCESSING },
    ]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      serverId: 3,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
    assert.strictEqual(saved.serverId, 3);
  });

  it('does not charge quota for a season the media already has', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 1 });
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber),
      [1]
    );
  });
});

describe('PUT /request/:requestId (quota)', () => {
  it('rejects adding seasons beyond the season limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 2 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
  });

  it('rejects adding seasons to a request older than the quota window', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', {
      tvQuotaLimit: 2,
      tvQuotaDays: 7,
    });
    const mediaRequest = await seedTvRequest(owner, [1, 2], {
      createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
  });

  it('allows swapping seasons at the season limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 2 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [3, 4],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [3, 4]
    );
  });

  it('rejects reassignment to a user without room for the existing seasons', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('admin@seerr.dev');
    const target = await seedUser('demo@seerr.dev', { tvQuotaLimit: 1 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      userId: target.id,
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, owner.id);
  });

  it('rejects reassignment of a movie request to a user at their limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRepo = getRepository(Media);

    const owner = await seedUser('admin@seerr.dev');
    const target = await seedUser('demo@seerr.dev', { movieQuotaLimit: 1 });

    // Uses up the target's single movie request
    await seedRequest();

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 55555,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const mediaRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: owner,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      userId: target.id,
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, owner.id);
  });

  it('allows reassignment to a user who bypasses quotas', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 1 });
    const target = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      userId: target.id,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, target.id);
  });

  it('allows an edit that exceeds the limit when the request ignores quota', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 2 });

    await seedTvRequest(owner, [1, 2], { tmdbId: 77777 });
    const mediaRequest = await seedTvRequest(owner, [1, 2], {
      ignoreQuota: true,
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2, 3]
    );
  });

  it('charges only the net increase when an edit both adds and removes', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev', { tvQuotaLimit: 4 });
    const mediaRequest = await seedTvRequest(owner, [1, 2, 3]);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 4, 5],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2, 4, 5]
    );
  });
});

const movieOptions = {
  serverId: 2,
  profileId: 9,
  rootFolder: '/chosen',
  tags: [3],
};

const tvOptions = { ...movieOptions, languageProfileId: 4 };

const noOptions = {
  serverId: null,
  profileId: null,
  rootFolder: null,
  languageProfileId: null,
  tags: null,
};

function storedOptions(request: MediaRequest) {
  return {
    serverId: request.serverId,
    profileId: request.profileId,
    rootFolder: request.rootFolder,
    languageProfileId: request.languageProfileId,
    tags: request.tags,
  };
}

describe('PUT /request/:requestId (advanced options)', () => {
  it('keeps the stored options when a regular requester edits their seasons', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    const stored = {
      serverId: 1,
      profileId: 5,
      rootFolder: '/stored',
      languageProfileId: 2,
      tags: [6],
    };
    await requestRepo.save(Object.assign(mediaRequest, stored));

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      ...tvOptions,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
    assert.deepStrictEqual(storedOptions(saved), stored);
  });

  it('rejects a regular requester editing their movie request as a series', async () => {
    const mediaRequest = await seedRequest();

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1],
      ...tvOptions,
    });

    assert.strictEqual(res.status, 403);
  });
});

describe('GET /request/:requestId', () => {
  it('omits notification settings from requestedBy and modifiedBy', async () => {
    const pending = await seedRequest();
    await seedUserSettings('demo@seerr.dev');
    await seedUserSettings('admin@seerr.dev');

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const approved = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(approved.status, 200);

    const res = await admin.get(`/request/${pending.id}`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.requestedBy.email, 'demo@seerr.dev');
    assert.strictEqual(res.body.modifiedBy.email, 'admin@seerr.dev');
    assert.ok(!('settings' in res.body.requestedBy));
    assert.ok(!('settings' in res.body.modifiedBy));
    assertNoCredentials(res.body);
  });
});

describe('Request boosts', () => {
  async function waitForBoostStatus(id: number, status: RequestBoostStatus) {
    const repository = getRepository(RequestBoost);
    for (let attempt = 0; attempt < 100; attempt++) {
      const boost = await repository.findOneByOrFail({ id });
      if (boost.status === status) return boost;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`Boost ${id} did not reach status ${status}`);
  }

  it('sends tags only for approvals that are committed', async (t) => {
    const original = await seedRequest(MediaRequestStatus.APPROVED);
    configureRadarr([{ id: 0 }]);
    await getRepository(Media).update(original.media.id, {
      serviceId: 0,
      externalServiceId: 50,
    });
    const movieTag = t.mock.method(
      RadarrAPI.prototype,
      'addMovieTag',
      async () => undefined
    );
    const boosts = getRepository(RequestBoost);
    const pending = await boosts.save(
      new RequestBoost({
        request: original,
        media: original.media,
        requestedBy: original.requestedBy,
        pointsAttemptId: 'boost-attempt',
      })
    );

    await assert.rejects(
      boosts.manager.transaction(async (manager) => {
        const boost = await manager.findOneByOrFail(RequestBoost, {
          id: pending.id,
        });
        boost.status = RequestBoostStatus.APPROVED;
        await manager.save(boost);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(movieTag.mock.callCount(), 0);
        throw new Error('Roll back boost approval');
      }),
      /Roll back boost approval/
    );
    assert.equal(
      (await boosts.findOneByOrFail({ id: pending.id })).status,
      RequestBoostStatus.PENDING
    );

    pending.status = RequestBoostStatus.APPROVED;
    await boosts.save(pending);
    await waitForBoostStatus(pending.id, RequestBoostStatus.APPLIED);
    assert.equal(movieTag.mock.callCount(), 1);
  });

  it('dispatches tags on approval without waiting for Radarr or Sonarr in the response', async (t) => {
    const movie = await seedRequest(MediaRequestStatus.APPROVED);
    const series = await seedPendingTvRequest(MediaRequestStatus.APPROVED);
    configureRadarr([{ id: 0 }]);
    configureSonarr([{ id: 0 }]);
    await getRepository(Media).update(movie.media.id, {
      serviceId: 0,
      externalServiceId: 50,
    });
    await getRepository(Media).update(series.media.id, {
      tvdbId: 1234,
      serviceId: 0,
      externalServiceId: 70,
    });
    await getRepository(User).update(movie.requestedBy.id, {
      boostPermissions: BoostPermission.BOOST_MOVIE,
    });
    const movieTagDelivery = Promise.withResolvers<void>();
    const movieTag = t.mock.method(
      RadarrAPI.prototype,
      'addMovieTag',
      () => movieTagDelivery.promise
    );
    const seriesTag = t.mock.method(
      SonarrAPI.prototype,
      'addSeriesTag',
      async () => undefined
    );
    const viewer = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');

    const pending = await viewer
      .post(`/request/${movie.id}/boost`)
      .send({ isSuperBoost: false })
      .expect(201);
    assert.equal(pending.body.status, RequestBoostStatus.PENDING);
    assert.equal(movieTag.mock.callCount(), 0);

    try {
      const approved = await manager
        .put(`/request/boost/${pending.body.id}/status`)
        .send({ isSuperBoost: false, status: RequestBoostStatus.APPROVED })
        .timeout(1500)
        .expect(200);
      assert.equal(approved.body.status, RequestBoostStatus.APPROVED);
    } finally {
      movieTagDelivery.resolve();
    }
    await waitForBoostStatus(pending.body.id, RequestBoostStatus.APPLIED);
    assert.deepEqual(movieTag.mock.calls[0].arguments, [
      50,
      movie.media.tmdbId,
      'boosted',
    ]);

    const autoApproved = await manager
      .post(`/request/${series.id}/boost`)
      .send({ isSuperBoost: true })
      .expect(201);
    assert.equal(autoApproved.body.status, RequestBoostStatus.APPROVED);
    await waitForBoostStatus(autoApproved.body.id, RequestBoostStatus.APPLIED);
    assert.deepEqual(seriesTag.mock.calls[0].arguments, [70, 'super-boosted']);
  });

  it('allows boosting a partially available series after its request is completed', async (t) => {
    const original = await seedPendingTvRequest(MediaRequestStatus.COMPLETED);
    configureSonarr([{ id: 0 }]);
    await getRepository(Media).update(original.media.id, {
      status: MediaStatus.PARTIALLY_AVAILABLE,
      serviceId: 0,
      externalServiceId: 70,
    });
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions: BoostPermission.BOOST_TV,
    });
    const tag = t.mock.method(
      SonarrAPI.prototype,
      'addSeriesTag',
      async () => undefined
    );
    const user = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const pending = await user
      .post(`/request/${original.id}/boost`)
      .send({ isSuperBoost: false })
      .expect(201);
    assert.equal(pending.body.status, RequestBoostStatus.PENDING);
    await manager
      .put(`/request/boost/${pending.body.id}/status`)
      .send({ isSuperBoost: false, status: RequestBoostStatus.APPROVED })
      .expect(200);
    await waitForBoostStatus(pending.body.id, RequestBoostStatus.APPLIED);
    assert.deepEqual(tag.mock.calls[0].arguments, [70, 'boosted']);
  });

  for (const resource of ['movie', 'series'] as const) {
    for (const isSuperBoost of [false, true]) {
      const service = resource === 'movie' ? 'Radarr' : 'Sonarr';
      const label = isSuperBoost ? 'super-boosted' : 'boosted';

      it(`applies the ${label} tag in ${service} only after approval`, async (t) => {
        const original =
          resource === 'movie'
            ? await seedRequest(MediaRequestStatus.APPROVED)
            : await seedPendingTvRequest(MediaRequestStatus.APPROVED);
        const externalId = resource === 'movie' ? 50 : 70;
        const tvdbId = 1234;
        const baseURL = `http://localhost:${resource === 'movie' ? 7878 : 8989}/api/v3`;
        configureRadarr([{ id: 0 }]);
        configureSonarr([{ id: 0 }]);
        await getRepository(Media).update(original.media.id, {
          serviceId: 0,
          externalServiceId: externalId,
          ...(resource === 'series' ? { tvdbId } : {}),
        });
        await getRepository(User).update(original.requestedBy.id, {
          boostPermissions: BoostPermission.BOOST | BoostPermission.SUPER_BOOST,
        });

        const user = await loginAs('demo@seerr.dev', 'test1234');
        const manager = await loginAs('admin@seerr.dev', 'test1234');

        // Exercise the real Servarr clients and mock only their outbound API calls.
        const get = t.mock.method(
          axios.Axios.prototype,
          'get',
          async function (
            this: { defaults: { baseURL?: string } },
            url: string
          ) {
            assert.equal(this.defaults.baseURL, baseURL);
            if (url === `/${resource}/${externalId}`) {
              return {
                data: {
                  id: externalId,
                  tmdbId: original.media.tmdbId,
                  tvdbId: resource === 'series' ? tvdbId + 1 : tvdbId,
                  tags: [2],
                },
              };
            }
            assert.equal(url, '/tag');
            return { data: [{ id: 2, label: 'keep' }] };
          }
        );
        const post = t.mock.method(axios.Axios.prototype, 'post', async () => ({
          data: { id: 9, label },
        }));
        const put = t.mock.method(axios.Axios.prototype, 'put', async () => ({
          data: [{ id: externalId, tags: [2, 9] }],
        }));

        const submit = `/request/${original.id}/boost`;
        const pending = await user
          .post(submit)
          .send({ isSuperBoost })
          .expect(201);
        assert.equal(pending.body.status, RequestBoostStatus.PENDING);
        const review = `/request/boost/${pending.body.id}/status`;

        const declined = await manager
          .put(review)
          .send({ isSuperBoost, status: RequestBoostStatus.DECLINED })
          .expect(200);
        assert.equal(declined.body.status, RequestBoostStatus.DECLINED);
        assert.equal(get.mock.callCount(), 0);
        assert.equal(post.mock.callCount(), 0);
        assert.equal(put.mock.callCount(), 0);

        const resubmitted = await user
          .post(submit)
          .send({ isSuperBoost })
          .expect(200);
        assert.equal(resubmitted.body.status, RequestBoostStatus.PENDING);
        const approved = await manager
          .put(review)
          .send({ isSuperBoost, status: RequestBoostStatus.APPROVED })
          .expect(200);
        assert.equal(approved.body.status, RequestBoostStatus.APPROVED);
        await waitForBoostStatus(pending.body.id, RequestBoostStatus.APPLIED);

        assert.deepEqual(
          get.mock.calls.map(({ arguments: args }) => args),
          [[`/${resource}/${externalId}`], ['/tag']]
        );
        assert.deepEqual(
          post.mock.calls.map(({ arguments: args }) => args),
          [['/tag', { label }]]
        );
        assert.deepEqual(
          put.mock.calls.map(({ arguments: args }) => args),
          [
            [
              `/${resource}/editor`,
              {
                [`${resource}Ids`]: [externalId],
                tags: [9],
                applyTags: 'add',
              },
            ],
          ]
        );
        const visible = await manager
          .get(`/request/boost?mediaId=${original.media.id}`)
          .expect(200);
        assert.equal(visible.body[0].status, RequestBoostStatus.APPLIED);
      });
    }
  }

  it('keeps unlinked boosts pending and uses the same approval for failed boosts', async (t) => {
    const movie = await seedRequest(MediaRequestStatus.APPROVED);
    const series = await seedPendingTvRequest(MediaRequestStatus.APPROVED, {
      is4k: true,
    });
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const standard = await manager
      .post(`/request/${movie.id}/boost`)
      .send({ isSuperBoost: false })
      .expect(201);
    const superBoost = await manager
      .post(`/request/${series.id}/boost`)
      .send({ isSuperBoost: true })
      .expect(201);
    const movieTag = t.mock.method(
      RadarrAPI.prototype,
      'addMovieTag',
      async () => undefined
    );
    const seriesTag = t.mock.method(
      SonarrAPI.prototype,
      'addSeriesTag',
      async () => undefined
    );
    seriesTag.mock.mockImplementationOnce(async () => {
      throw new Error('Temporary Sonarr failure');
    });
    assert.equal(standard.body.status, RequestBoostStatus.PENDING);
    assert.equal(superBoost.body.status, RequestBoostStatus.PENDING);
    const statusUrl = `/request/boost/${superBoost.body.id}/status`;
    const approval = {
      isSuperBoost: true,
      status: RequestBoostStatus.APPROVED,
    };
    const unlinked = await manager.put(statusUrl).send(approval).expect(200);
    assert.equal(unlinked.body.status, RequestBoostStatus.PENDING);
    assert.equal(unlinked.body.waitingForItem, true);
    assert.equal(movieTag.mock.callCount(), 0);
    assert.equal(seriesTag.mock.callCount(), 0);

    configureRadarr([{ id: 0 }]);
    configureSonarr([{ id: 1 }, { id: 2, is4k: true }]);
    await getRepository(Media).update(movie.media.id, {
      serviceId: 0,
      externalServiceId: 50,
    });
    await getRepository(Media).update(series.media.id, {
      tvdbId: 1234,
      serviceId: 1,
      externalServiceId: 60,
      serviceId4k: 2,
      externalServiceId4k: 70,
    });
    assert.equal(movieTag.mock.callCount(), 0);
    assert.equal(seriesTag.mock.callCount(), 0);
    await manager
      .put(`/request/boost/${standard.body.id}/status`)
      .send({ isSuperBoost: false, status: RequestBoostStatus.APPROVED })
      .expect(200);
    await manager.put(statusUrl).send(approval).expect(200);
    await waitForBoostStatus(standard.body.id, RequestBoostStatus.APPLIED);
    await waitForBoostStatus(superBoost.body.id, RequestBoostStatus.FAILED);
    assert.deepEqual(movieTag.mock.calls[0].arguments, [
      50,
      movie.media.tmdbId,
      'boosted',
    ]);
    assert.deepEqual(seriesTag.mock.calls[0].arguments, [70, 'super-boosted']);
    await getRepository(User).update(series.requestedBy.id, {
      permissions: Permission.MANAGE_REQUESTS,
    });
    const retryingManager = await loginAs('demo@seerr.dev', 'test1234');
    const approvedAgain = await retryingManager
      .put(statusUrl)
      .send(approval)
      .expect(200);
    assert.equal(approvedAgain.body.status, RequestBoostStatus.APPROVED);
    const applied = await waitForBoostStatus(
      superBoost.body.id,
      RequestBoostStatus.APPLIED
    );
    assert.equal(applied.serviceId, 2);
    const retried = await getRepository(RequestBoost).findOneOrFail({
      where: { id: applied.id },
      relations: { reviewedBy: true },
    });
    assert.equal(retried.reviewedBy?.id, series.requestedBy.id);

    const repeated = await manager.put(statusUrl).send(approval).expect(200);
    assert.equal(repeated.body.status, RequestBoostStatus.APPLIED);
    await manager
      .put(statusUrl)
      .send({ isSuperBoost: true, status: RequestBoostStatus.APPLIED })
      .expect(400);
    assert.equal(movieTag.mock.callCount(), 1);
    assert.equal(seriesTag.mock.callCount(), 2);
  });

  it('rejects boosts for available media and creates one row for concurrent submissions', async () => {
    const original = await seedRequest(MediaRequestStatus.APPROVED);
    const owner = await loginAs('demo@seerr.dev', 'test1234');
    const submit = `/request/${original.id}/boost`;
    await owner.post(submit).send({ isSuperBoost: false }).expect(403);
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions: BoostPermission.BOOST_MOVIE,
    });
    await owner.post(submit).send({ isSuperBoost: true }).expect(403);
    await getRepository(Media).update(original.media.id, {
      status: MediaStatus.AVAILABLE,
    });
    await owner.post(submit).send({ isSuperBoost: false }).expect(409);
    await getRepository(Media).update(original.media.id, {
      status: MediaStatus.PROCESSING,
    });
    const attempts = await Promise.all([
      owner.post(submit).send({ isSuperBoost: false }),
      owner.post(submit).send({ isSuperBoost: false }),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(await getRepository(RequestBoost).count(), 1);
  });

  it('allows declined boosts and Super Boosts to be resubmitted without allowing duplicates', async () => {
    const original = await seedRequest(MediaRequestStatus.APPROVED);
    const boosts = getRepository(RequestBoost);
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions:
        BoostPermission.BOOST_MOVIE | BoostPermission.SUPER_BOOST_MOVIE,
    });
    const user = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const submit = `/request/${original.id}/boost`;
    const created = await user
      .post(submit)
      .send({ isSuperBoost: false })
      .expect(201);
    const review = `/request/boost/${created.body.id}/status`;
    const decline = async (isSuperBoost: boolean) => {
      const declined = await manager
        .put(review)
        .send({
          isSuperBoost,
          status: RequestBoostStatus.DECLINED,
        })
        .expect(200);
      assert.equal(declined.body.status, RequestBoostStatus.DECLINED);
      const record = await boosts.findOneOrFail({
        where: { id: created.body.id },
        relations: { reviewedBy: true },
      });
      assert.ok(record.reviewedBy);
      assert.ok(record.reviewedAt);
    };
    await decline(false);

    // Simultaneous retries must still result in a single active boost.
    const attempts = await Promise.all([
      user.post(submit).send({ isSuperBoost: false }),
      user.post(submit).send({ isSuperBoost: false }),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
    const pending = await boosts.findOneOrFail({
      where: { id: created.body.id },
      relations: { reviewedBy: true, requestedBy: true },
    });
    assert.equal(pending.status, RequestBoostStatus.PENDING);
    assert.equal(pending.reviewedBy, null);
    assert.equal(pending.reviewedAt, null);
    assert.equal(pending.requestedBy.id, original.requestedBy.id);
    const queue = await manager
      .get('/request?filter=pendingboosts')
      .expect(200);
    assert.deepEqual(
      queue.body.results.map(({ id }: { id: number }) => id),
      [original.id]
    );

    // A declined Super Boost can be submitted again as either type.
    await decline(false);
    const superBoost = await user
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(200);
    assert.equal(superBoost.body.status, RequestBoostStatus.PENDING);
    await decline(true);
    const resubmitted = await user
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(200);
    assert.equal(resubmitted.body.status, RequestBoostStatus.PENDING);
    await user.post(submit).send({ isSuperBoost: true }).expect(409);
    await decline(true);
    const regular = await user
      .post(submit)
      .send({ isSuperBoost: false })
      .expect(200);
    assert.equal(regular.body.status, RequestBoostStatus.PENDING);
    assert.equal(regular.body.isSuperBoost, false);
    assert.equal(await boosts.count(), 1);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: original.id }))
        .status,
      MediaRequestStatus.APPROVED
    );
  });

  it('applies the current auto-approval permission when resubmitting a declined 4K Super Boost', async (t) => {
    const original = await seedPendingTvRequest(MediaRequestStatus.APPROVED, {
      is4k: true,
    });
    configureSonarr([{ id: 2, is4k: true }]);
    await getRepository(Media).update(original.media.id, {
      tvdbId: 1234,
      serviceId4k: 2,
      externalServiceId4k: 70,
    });
    const tag = t.mock.method(
      SonarrAPI.prototype,
      'addSeriesTag',
      async () => undefined
    );
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions: BoostPermission.SUPER_BOOST_4K_TV,
    });
    const user = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const submit = `/request/${original.id}/boost`;
    const created = await user
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(201);
    assert.equal(created.body.status, RequestBoostStatus.PENDING);
    await manager
      .put(`/request/boost/${created.body.id}/status`)
      .send({
        isSuperBoost: true,
        status: RequestBoostStatus.DECLINED,
      })
      .expect(200);
    assert.equal(tag.mock.callCount(), 0);
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions: BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K_TV,
    });
    // Auto-approval alone does not authorize resubmission.
    await user.post(submit).send({ isSuperBoost: true }).expect(403);
    await getRepository(User).update(original.requestedBy.id, {
      boostPermissions:
        BoostPermission.SUPER_BOOST_4K_TV |
        BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K_TV,
    });
    const resubmitted = await user
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(200);
    assert.equal(resubmitted.body.status, RequestBoostStatus.APPROVED);
    await waitForBoostStatus(created.body.id, RequestBoostStatus.APPLIED);
    assert.equal(tag.mock.callCount(), 1);
    assert.equal(await getRepository(RequestBoost).count(), 1);
  });

  it('rejects both boost types before request approval and lets non-owners boost after approval', async (t) => {
    const requester = await seedUser('admin@seerr.dev');
    const original = await seedRequest(MediaRequestStatus.PENDING, {
      requestedBy: requester,
    });
    const booster = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const submit = `/request/${original.id}/boost`;
    const boosterUser = await seedUser('demo@seerr.dev');
    await getRepository(User).update(boosterUser.id, {
      boostPermissions:
        BoostPermission.BOOST |
        BoostPermission.SUPER_BOOST |
        BoostPermission.AUTO_APPROVE_SUPER_BOOST,
    });

    await booster.post(submit).send({ isSuperBoost: false }).expect(409);
    await booster.post(submit).send({ isSuperBoost: true }).expect(409);
    assert.equal(await getRepository(RequestBoost).count(), 0);
    await getRepository(MediaRequest).update(original.id, {
      status: MediaRequestStatus.APPROVED,
    });

    const created = await booster
      .post(submit)
      .send({ isSuperBoost: false })
      .expect(201);
    assert.equal(created.body.status, RequestBoostStatus.PENDING);
    await booster.post(submit).send({ isSuperBoost: false }).expect(409);
    const submitted = await getRepository(RequestBoost).findOneOrFail({
      where: { id: created.body.id },
      relations: { requestedBy: true },
    });
    assert.equal(submitted.requestedBy.email, 'demo@seerr.dev');

    // Approved original requests must still appear in the pending boost queue.
    const queue = await manager
      .get('/request?filter=pendingboosts')
      .expect(200);
    assert.deepEqual(
      queue.body.results.map(({ id }: { id: number }) => id),
      [original.id]
    );

    const review = `/request/boost/${created.body.id}/status`;
    const approval = {
      isSuperBoost: false,
      status: RequestBoostStatus.APPROVED,
    };
    await booster.put(review).send(approval).expect(403);
    configureRadarr([{ id: 0 }]);
    await getRepository(Media).update(original.media.id, {
      serviceId: 0,
      externalServiceId: 50,
    });
    t.mock.method(RadarrAPI.prototype, 'addMovieTag', async () => undefined);
    const approved = await manager.put(review).send(approval).expect(200);
    assert.equal(approved.body.status, RequestBoostStatus.APPROVED);
    await waitForBoostStatus(created.body.id, RequestBoostStatus.APPLIED);
    assert.equal(approved.body.waitingForItem, false);

    await getRepository(User).update(requester.id, {
      permissions: Permission.REQUEST,
      boostPermissions:
        BoostPermission.SUPER_BOOST_MOVIE |
        BoostPermission.AUTO_APPROVE_BOOST_MOVIE,
    });
    const upgraded = await manager
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(200);
    assert.equal(upgraded.body.id, created.body.id);
    assert.equal(upgraded.body.status, RequestBoostStatus.PENDING);
    assert.equal(upgraded.body.isSuperBoost, true);
    const upgradedRecord = await getRepository(RequestBoost).findOneOrFail({
      where: { id: created.body.id },
      relations: { requestedBy: true },
    });
    assert.equal(upgradedRecord.requestedBy.id, requester.id);
    await getRepository(User).update(requester.id, {
      permissions: requester.permissions,
    });
    const stale = await manager.put(review).send(approval).expect(200);
    assert.equal(stale.body.isSuperBoost, true);
    assert.equal(stale.body.status, RequestBoostStatus.PENDING);
    const declined = await manager
      .put(review)
      .send({ isSuperBoost: true, status: RequestBoostStatus.DECLINED })
      .expect(200);
    assert.equal(declined.body.status, RequestBoostStatus.DECLINED);

    const visible = await booster
      .get(`/request/boost?mediaId=${original.media.id}`)
      .expect(200);
    // Only request managers receive the Boost payer ID for balance review.
    const { requestedById, ...publicBoost } = declined.body;
    assert.equal(requestedById, requester.id);
    assert.deepEqual(visible.body, [{ ...publicBoost, canUpgrade: false }]);
    assert.equal(await getRepository(RequestBoost).count(), 1);
  });

  it('lets managers remove a Boost and keeps the original request if tag removal fails or succeeds', async (t) => {
    const original = await seedRequest();
    configureRadarr([{ id: 0 }]);
    const boosts = getRepository(RequestBoost);
    const boost = await boosts.save(
      new RequestBoost({
        media: original.media,
        request: original,
        requestedBy: original.requestedBy,
        pointsAttemptId: 'boost-attempt',
        status: RequestBoostStatus.APPLIED,
        serviceId: 0,
        externalServiceId: 50,
      })
    );
    const removeTags = t.mock.method(
      RadarrAPI.prototype,
      'removeMovieTags',
      async () => undefined
    );
    removeTags.mock.mockImplementationOnce(async () => {
      throw new Error('Radarr unavailable');
    });
    const user = await loginAs('demo@seerr.dev', 'test1234');
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    const path = `/request/boost/${boost.id}`;
    await user.delete(path).query({ type: 'boost' }).expect(403);
    await manager.delete(path).query({ type: 'superBoost' }).expect(409);
    assert.equal(removeTags.mock.callCount(), 0);
    await manager.delete(path).query({ type: 'boost' }).expect(502);
    assert.ok(await boosts.existsBy({ id: boost.id }));
    await manager.delete(path).query({ type: 'boost' }).expect(204);
    assert.deepEqual(removeTags.mock.calls[1].arguments, [
      50,
      original.media.tmdbId,
      ['boosted'],
    ]);
    assert.equal(await boosts.existsBy({ id: boost.id }), false);
    assert.ok(await getRepository(MediaRequest).existsBy({ id: original.id }));
    assert.ok(await getRepository(Media).existsBy({ id: original.media.id }));
  });

  it('removes an upgraded 4K Super Boost from Sonarr using its recorded target', async (t) => {
    const series = await seedPendingTvRequest(MediaRequestStatus.PENDING, {
      is4k: true,
    });
    configureSonarr([{ id: 1 }, { id: 2, is4k: true }]);
    await getRepository(Media).update(series.media.id, {
      tvdbId: 1234,
      serviceId: 1,
      externalServiceId: 60,
    });
    const boosts = getRepository(RequestBoost);
    const boost = await boosts.save(
      new RequestBoost({
        media: series.media,
        request: series,
        requestedBy: series.requestedBy,
        pointsAttemptId: 'boost-attempt',
        is4k: true,
        isSuperBoost: true,
        status: RequestBoostStatus.PENDING,
        serviceId: 2,
        externalServiceId: 70,
      })
    );
    const removeTags = t.mock.method(
      SonarrAPI.prototype,
      'removeSeriesTags',
      async () => undefined
    );
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    await manager
      .delete(`/request/boost/${boost.id}`)
      .query({ type: 'superBoost' })
      .expect(204);
    assert.deepEqual(removeTags.mock.calls[0].arguments, [
      70,
      ['super-boosted', 'boosted'],
    ]);
    assert.equal(await boosts.existsBy({ id: boost.id }), false);
    assert.ok(await getRepository(MediaRequest).existsBy({ id: series.id }));
  });

  it('preserves the recorded cleanup target when an approved upgrade is no longer eligible before dispatch', async (t) => {
    const original = await seedRequest(MediaRequestStatus.APPROVED);
    configureRadarr([{ id: 0 }, { id: 1 }]);
    await getRepository(Media).update(original.media.id, {
      status: MediaStatus.AVAILABLE,
      serviceId: 1,
      externalServiceId: 60,
    });
    const addTag = t.mock.method(
      RadarrAPI.prototype,
      'addMovieTag',
      async () => undefined
    );
    const removeTags = t.mock.method(
      RadarrAPI.prototype,
      'removeMovieTags',
      async () => undefined
    );
    // An upgraded boost can still have the original Boost tag on its prior target.
    const boost = await getRepository(RequestBoost).save(
      new RequestBoost({
        media: original.media,
        request: original,
        requestedBy: original.requestedBy,
        pointsAttemptId: 'boost-attempt',
        isSuperBoost: true,
        status: RequestBoostStatus.APPROVED,
        serviceId: 0,
        externalServiceId: 50,
      })
    );
    const failed = await waitForBoostStatus(
      boost.id,
      RequestBoostStatus.FAILED
    );
    assert.equal(addTag.mock.callCount(), 0);
    assert.equal(failed.serviceId, 0);
    assert.equal(failed.externalServiceId, 50);
    const manager = await loginAs('admin@seerr.dev', 'test1234');
    await manager
      .delete(`/request/boost/${boost.id}`)
      .query({ type: 'superBoost' })
      .expect(204);
    assert.deepEqual(removeTags.mock.calls[0].arguments, [
      50,
      original.media.tmdbId,
      ['super-boosted', 'boosted'],
    ]);
  });

  it('requires a matching 4K Super Boost grant and independently auto-approves it', async (t) => {
    const original = await seedRequest(MediaRequestStatus.APPROVED, {
      is4k: true,
    });
    const owner = await loginAs('demo@seerr.dev', 'test1234');
    const submit = `/request/${original.id}/boost`;
    await getRepository(User).update(original.requestedBy.id, {
      permissions: Permission.REQUEST_4K | Permission.AUTO_APPROVE_4K,
      boostPermissions:
        BoostPermission.SUPER_BOOST_MOVIE | BoostPermission.SUPER_BOOST_4K_TV,
    });
    await owner.post(submit).send({ isSuperBoost: true }).expect(403);

    await getRepository(User).update(original.requestedBy.id, {
      permissions: Permission.NONE,
      boostPermissions:
        BoostPermission.SUPER_BOOST_4K_MOVIE |
        BoostPermission.AUTO_APPROVE_SUPER_BOOST_4K_MOVIE,
    });
    configureRadarr([{ id: 0, is4k: true }]);
    t.mock.method(RadarrAPI.prototype, 'addMovieTag', async () => undefined);
    await getRepository(Media).update(original.media.id, {
      status: MediaStatus.AVAILABLE,
      serviceId4k: 0,
      externalServiceId4k: 51,
    });
    const boost = await owner
      .post(submit)
      .send({ isSuperBoost: true })
      .expect(201);
    assert.equal(boost.body.is4k, true);
    assert.equal(boost.body.status, RequestBoostStatus.APPROVED);
    await waitForBoostStatus(boost.body.id, RequestBoostStatus.APPLIED);
    const persisted = await getRepository(RequestBoost).findOneOrFail({
      where: { id: boost.body.id },
      relations: { reviewedBy: true },
    });
    assert.equal(persisted.reviewedBy?.id, original.requestedBy.id);
  });
});

describe('POST /request/:requestId/:status', () => {
  const cases = [
    { action: 'approve', expected: MediaRequestStatus.APPROVED },
    { action: 'decline', expected: MediaRequestStatus.DECLINED },
  ] as const;

  for (const { action, expected } of cases) {
    it(`transitions to ${action}d and records the acting user`, async () => {
      const repo = getRepository(MediaRequest);
      const pending = await seedRequest();
      const admin = await loginAs('admin@seerr.dev', 'test1234');

      const res = await admin.post(`/request/${pending.id}/${action}`);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, expected);
      assert.strictEqual(res.body.modifiedBy.email, 'admin@seerr.dev');

      const persisted = await repo.findOneOrFail({
        where: { id: pending.id },
        relations: { modifiedBy: true },
      });

      assert.strictEqual(persisted.status, expected);
      assert.strictEqual(persisted.modifiedBy?.email, 'admin@seerr.dev');
      assert.ok(persisted.updatedAt > pending.updatedAt);
    });
  }

  it('rejects a status the route does not define', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/frobnicate`);

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /approve/i);

    const persisted = await repo.findOneOrFail({
      where: { id: pending.id },
      relations: { modifiedBy: true },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.PENDING);
    assert.ok(!persisted.modifiedBy);
  });

  it('refuses to act on a request that is no longer pending', async () => {
    const repo = getRepository(MediaRequest);
    const approved = await seedRequest(MediaRequestStatus.APPROVED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${approved.id}/decline`);

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /pending/i);

    const persisted = await repo.findOneOrFail({ where: { id: approved.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
  });

  it('applies only one of a concurrent approve and decline', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const [approve, decline] = await Promise.all([
      admin.post(`/request/${pending.id}/approve`),
      admin.post(`/request/${pending.id}/decline`),
    ]);

    assert.deepStrictEqual([approve.status, decline.status].sort(), [200, 409]);

    const persisted = await repo.findOneOrFail({ where: { id: pending.id } });
    assert.strictEqual(
      persisted.status,
      approve.status === 200
        ? MediaRequestStatus.APPROVED
        : MediaRequestStatus.DECLINED
    );
  });

  it('rejects the removed pending verb even on a non-pending request', async () => {
    const repo = getRepository(MediaRequest);
    const declined = await seedRequest(MediaRequestStatus.DECLINED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${declined.id}/pending`);

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /approve/i);

    const persisted = await repo.findOneOrFail({ where: { id: declined.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.DECLINED);
  });
});

describe('POST /request/:requestId/approve, season missing from Sonarr', () => {
  async function waitForNotification(type: Notification) {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (
        sendNotificationMock.calls.some(
          (call) => (call.arguments as unknown[])[2] === type
        )
      ) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.fail('notification was never sent');
  }

  it('links the series Sonarr added and still fails the request', async (t) => {
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1, 2]);
    mediaRequest.media.tvdbId = 454109;
    await getRepository(Media).save(mediaRequest.media);

    configureSonarr([{}]);
    t.after(() => configureSonarr([]));
    t.mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      title: 'Test Show',
      seasons: [{ seasonNumber: 1, monitored: true }],
    }));
    t.mock.method(axios.Axios.prototype, 'post', async () => ({
      data: { id: 9, title: 'Test Show', titleSlug: 'test-show' },
    }));

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${mediaRequest.id}/approve`);

    assert.strictEqual(res.status, 200);
    await waitForNotification(Notification.MEDIA_FAILED);

    const media = await getRepository(Media).findOneOrFail({
      where: { id: mediaRequest.media.id },
    });
    assert.strictEqual(media.serviceId, 0);
    assert.strictEqual(media.externalServiceId, 9);
    assert.strictEqual(media.externalServiceSlug, 'test-show');

    const failed = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(failed.status, MediaRequestStatus.FAILED);
  });

  it('sends the request to Sonarr on retry when a requested season has no row', async (t) => {
    const requester = await seedUser('demo@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1, 2]);
    mediaRequest.status = MediaRequestStatus.FAILED;
    await getRepository(MediaRequest).save(mediaRequest);

    // Sonarr never had season 2, so the scanner made no row for it
    mediaRequest.media.tvdbId = 454109;
    mediaRequest.media.status = MediaStatus.AVAILABLE;
    mediaRequest.media.seasons = [
      new Season({
        seasonNumber: 1,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      }),
    ];
    await getRepository(Media).save(mediaRequest.media);

    configureSonarr([{}]);
    t.after(() => configureSonarr([]));
    const sentSeasons: number[][] = [];
    t.mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async (options: AddSeriesOptions) => {
        sentSeasons.push([...options.seasons].sort((a, b) => a - b));
        return { id: 9, title: 'Test Show', titleSlug: 'test-show' };
      }
    );

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${mediaRequest.id}/retry`);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(sentSeasons, [[2]]);

    const retried = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(retried.status, MediaRequestStatus.APPROVED);
  });

  it('fails the request instead of deleting the series when there is no TVDB ID', async (t) => {
    // Neither TMDB nor the media row has a TVDB ID
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 67890,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );
    const requester = await seedUser('demo@seerr.dev');
    const otherRequester = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(requester, [1, 2]);
    const otherRequest = await seedTvRequest(otherRequester, [3]);

    configureSonarr([{}]);
    t.after(() => configureSonarr([]));

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${mediaRequest.id}/approve`);

    assert.strictEqual(res.status, 200);
    await waitForNotification(Notification.MEDIA_FAILED);

    const failed = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(failed.status, MediaRequestStatus.FAILED);

    const keptMedia = await getRepository(Media).findOneOrFail({
      where: { id: media.id },
    });
    assert.strictEqual(keptMedia.status, MediaStatus.AVAILABLE);

    await getRepository(MediaRequest).findOneOrFail({
      where: { id: otherRequest.id },
    });
  });
});

describe('POST /request/:requestId/retry', () => {
  it('re-approves a failed request and records the acting user', async () => {
    const repo = getRepository(MediaRequest);
    const failed = await seedRequest(MediaRequestStatus.FAILED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(res.body.modifiedBy.email, 'admin@seerr.dev');

    const persisted = await repo.findOneOrFail({
      where: { id: failed.id },
      relations: { modifiedBy: true },
    });

    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(persisted.modifiedBy?.email, 'admin@seerr.dev');
    assert.ok(persisted.updatedAt > failed.updatedAt);
  });

  it('refuses to retry a request that has not failed', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/retry`);

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /failed/i);

    const persisted = await repo.findOneOrFail({ where: { id: pending.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.PENDING);
  });

  it('sends a concurrently retried request to *arr once', async (t) => {
    const repo = getRepository(MediaRequest);
    const failed = await seedRequest(MediaRequestStatus.FAILED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const sendToRadarr = t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );

    const results = await Promise.all([
      admin.post(`/request/${failed.id}/retry`),
      admin.post(`/request/${failed.id}/retry`),
    ]);

    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.strictEqual(sendToRadarr.mock.callCount(), 1);

    const persisted = await repo.findOneOrFail({ where: { id: failed.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
  });

  it('keeps a completed season completed when a failed request is retried', async () => {
    const repo = getRepository(MediaRequest);
    const requestedBy = await seedUser('demo@seerr.dev');
    const media = await seedMediaSeasons(67890, [
      { seasonNumber: 1, status: MediaStatus.DELETED },
      { seasonNumber: 2, status: MediaStatus.PARTIALLY_AVAILABLE },
    ]);
    const failed = await repo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.FAILED,
        media,
        requestedBy,
        is4k: false,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.COMPLETED,
          }),
          new SeasonRequest({
            seasonNumber: 2,
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 200);

    const persisted = await repo.findOneOrFail({ where: { id: failed.id } });
    assert.deepStrictEqual(
      persisted.seasons
        .sort((a, b) => a.seasonNumber - b.seasonNumber)
        .map((s) => s.status),
      [MediaRequestStatus.COMPLETED, MediaRequestStatus.APPROVED]
    );
  });

  it('completes a failed request on retry when all its seasons are completed', async () => {
    const repo = getRepository(MediaRequest);
    const requestedBy = await seedUser('demo@seerr.dev');
    const media = await seedMediaSeasons(67890, [
      { seasonNumber: 1, status: MediaStatus.PARTIALLY_AVAILABLE },
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);
    const failed = await repo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.FAILED,
        media,
        requestedBy,
        is4k: false,
        seasons: [1, 2].map(
          (seasonNumber) =>
            new SeasonRequest({
              seasonNumber,
              status: MediaRequestStatus.COMPLETED,
            })
        ),
      })
    );
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 200);

    const persisted = await repo.findOneOrFail({ where: { id: failed.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.COMPLETED);
  });
});

describe('POST /request/:requestId/:status, unresolved *arr server', () => {
  afterEach(() => {
    // configureRadarr/configureSonarr mutate the shared settings singleton and
    // nothing else resets it; clear it so later suites start clean.
    const settings = getSettings();
    settings.radarr = [];
    settings.sonarr = [];
  });

  function failedNotificationSent(): boolean {
    return sendNotificationMock.calls.some(
      (call) => call.arguments[2] === Notification.MEDIA_FAILED
    );
  }

  it('fails a movie request whose serverId no longer exists instead of silently abandoning it', async () => {
    configureRadarr([{ id: 0, isDefault: false, is4k: false }]);
    getSettings().sonarr = [];

    const pending = await seedRequest(MediaRequestStatus.PENDING, {
      serverId: 999,
    });
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.FAILED);

    const media = await getRepository(Media).findOneOrFail({
      where: { id: pending.media.id },
    });
    assert.strictEqual(media.status, MediaStatus.UNKNOWN);

    assert.ok(failedNotificationSent());
  });

  it('completes a movie request whose serverId no longer exists when the media is already available', async () => {
    configureRadarr([{ id: 0, isDefault: false, is4k: false }]);
    getSettings().sonarr = [];

    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);
    const userRepo = getRepository(User);

    const requestedBy = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 12346,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const pending = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy,
        is4k: false,
        serverId: 999,
        updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      })
    );

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await requestRepo.findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.COMPLETED);
    assert.strictEqual(failedNotificationSent(), false);

    const availableCalls = managerSendNotificationMock.calls.filter(
      (call) => call.arguments[0] === Notification.MEDIA_AVAILABLE
    );
    assert.strictEqual(availableCalls.length, 1);
  });

  it('does not fail a movie request when no default Radarr server is configured (silent skip preserved)', async () => {
    configureRadarr([{ isDefault: false, is4k: false }]);
    getSettings().sonarr = [];

    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(failedNotificationSent(), false);
  });

  it('completes a series request whose serverId no longer exists when every requested season is already available', async () => {
    configureSonarr([{ id: 0, isDefault: false, is4k: false }]);
    getSettings().radarr = [];

    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);
    const userRepo = getRepository(User);

    const requestedBy = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    // Media is only PARTIALLY_AVAILABLE overall, but the requested season is.
    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 67891,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          }),
          new Season({
            seasonNumber: 2,
            status: MediaStatus.PENDING,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );

    const pending = await requestRepo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy,
        is4k: false,
        serverId: 999,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.PENDING,
          }),
        ],
        updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      })
    );

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await requestRepo.findOneOrFail({
      where: { id: pending.id },
      relations: { seasons: true },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.COMPLETED);
    assert.ok(
      persisted.seasons.every(
        (season) => season.status === MediaRequestStatus.COMPLETED
      )
    );
    assert.strictEqual(failedNotificationSent(), false);

    const availableCalls = managerSendNotificationMock.calls.filter(
      (call) => call.arguments[0] === Notification.MEDIA_AVAILABLE
    );
    assert.strictEqual(availableCalls.length, 1);
  });

  it('still fails a series request whose serverId no longer exists when only some requested seasons are available', async () => {
    configureSonarr([{ id: 0, isDefault: false, is4k: false }]);
    getSettings().radarr = [];

    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);
    const userRepo = getRepository(User);

    const requestedBy = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    // Season 1 is available, but this request also covers season 2, which isn't.
    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 67892,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          }),
          new Season({
            seasonNumber: 2,
            status: MediaStatus.PENDING,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );

    const pending = await requestRepo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy,
        is4k: false,
        serverId: 999,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.PENDING,
          }),
          new SeasonRequest({
            seasonNumber: 2,
            status: MediaRequestStatus.PENDING,
          }),
        ],
        updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      })
    );

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await requestRepo.findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.FAILED);
    assert.ok(failedNotificationSent());
  });

  it('does not fail a series request when no default Sonarr server is configured (silent skip preserved)', async () => {
    configureSonarr([{ isDefault: false, is4k: false }]);
    getSettings().radarr = [];

    const pending = await seedPendingTvRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(failedNotificationSent(), false);
  });

  it('fails a movie request with an explicit serverId when the last Radarr server is deleted', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const pending = await seedRequest(MediaRequestStatus.PENDING, {
      serverId: 0,
    });
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.FAILED);

    assert.ok(failedNotificationSent());
  });

  it('fails a series request with an explicit serverId when the last Sonarr server is deleted', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const pending = await seedPendingTvRequest(MediaRequestStatus.PENDING, {
      serverId: 0,
    });
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.FAILED);

    assert.ok(failedNotificationSent());
  });

  it('does not fail a movie request without an override when the last Radarr server is deleted (silent skip preserved)', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(failedNotificationSent(), false);
  });

  it('does not fail a series request without an override when the last Sonarr server is deleted (silent skip preserved)', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const pending = await seedPendingTvRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);
    assert.strictEqual(res.status, 200);

    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(failedNotificationSent(), false);
  });
});

describe('DELETE /request/:requestId, deleted media status restoration', () => {
  async function seedDeletedMediaScenario() {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99001,
        status: MediaStatus.DELETED,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const staleRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: false,
        isAutoRequest: true,
      })
    );

    media.status = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    return { media, staleRequest, newRequest, admin };
  }

  it('restores media status to DELETED when the re-request is deleted and a stale completed request remains', async () => {
    const mediaRepo = getRepository(Media);
    const { media, newRequest } = await seedDeletedMediaScenario();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${newRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.DELETED);
  });

  it('restores media status4k to DELETED when the re-request is deleted and a stale completed request remains', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99003,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.DELETED,
      })
    );

    await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: true,
        isAutoRequest: true,
      })
    );

    media.status4k = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: true,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${newRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status4k, MediaStatus.DELETED);
  });

  it('resets media status to UNKNOWN when the stale completed request is also deleted', async () => {
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);
    const { media, newRequest, staleRequest } =
      await seedDeletedMediaScenario();

    const agent = await loginAs('admin@seerr.dev', 'test1234');

    await agent.delete(`/request/${newRequest.id}`);

    const res = await agent.delete(`/request/${staleRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.UNKNOWN);

    const remaining = await requestRepo.find({
      where: { media: { id: media.id } },
    });
    assert.strictEqual(remaining.length, 0);
  });

  it('resets media status4k to UNKNOWN when the stale completed 4K request is also deleted', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99004,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.DELETED,
      })
    );

    const staleRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: true,
        isAutoRequest: true,
      })
    );

    media.status4k = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: true,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');

    await agent.delete(`/request/${newRequest.id}`);

    const res = await agent.delete(`/request/${staleRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status4k, MediaStatus.UNKNOWN);
  });

  it('does not reset media status when other active requests still exist', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99002,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const req1 = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${req1.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.PENDING);
  });

  it('does not reset media status when status is PARTIALLY_AVAILABLE and only completed requests remain', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99005,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const completedRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${completedRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.PARTIALLY_AVAILABLE);
  });
});

describe('POST /request (movie), override rules', () => {
  it('applies an override rule when the default Radarr server id differs from its array index', async () => {
    configureRadarr([{ id: 5, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 5,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88001,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/movies');
  });

  it('applies an override rule when the default Radarr server id matches its array index (sanity check)', async () => {
    configureRadarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 0,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88002,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/movies');
  });

  it('does not apply an unrelated override rule when there is no default Radarr server configured', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 999,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88005,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });

  it('applies the selected server override rule when a specific server is requested', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, is4k: false },
    ]);
    getSettings().sonarr = [];

    const friend = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 2,
        users: String(friend.id),
        rootFolder: '/selected/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88007,
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/selected/movies');
  });

  it('does not apply the default server override rule when another server is requested', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, is4k: false },
    ]);
    getSettings().sonarr = [];

    const friend = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 1,
        users: String(friend.id),
        rootFolder: '/default/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88008,
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });

  it('falls back to the default server override rule when the requested server does not exist', async () => {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 1,
        users: String(friend.id),
        rootFolder: '/default/movies',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88009,
      serverId: 7,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/default/movies');
  });
});

describe('POST /request (tv), override rules', () => {
  it('applies an override rule when the default Sonarr server id differs from its array index', async () => {
    configureSonarr([{ id: 5, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 5,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88003,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/tv');
  });

  it('applies an override rule when the default Sonarr server id matches its array index (sanity check)', async () => {
    configureSonarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 0,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88004,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/tv');
  });

  it('does not apply an unrelated override rule when there is no default Sonarr server configured', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 999,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88006,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });

  it('applies the selected server override rule when a specific server is requested', async () => {
    configureSonarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, is4k: false },
    ]);
    getSettings().radarr = [];

    const friend = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 2,
        users: String(friend.id),
        rootFolder: '/selected/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88011,
      seasons: [1],
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/selected/tv');
  });

  it('does not apply the default server override rule when another server is requested', async () => {
    configureSonarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, is4k: false },
    ]);
    getSettings().radarr = [];

    const friend = await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 1,
        users: String(friend.id),
        rootFolder: '/default/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88012,
      seasons: [1],
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });

  it('falls back to the default server override rule when the requested server does not exist', async () => {
    configureSonarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 1,
        users: String(friend.id),
        rootFolder: '/default/tv',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88013,
      seasons: [1],
      serverId: 7,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/default/tv');
  });
});

describe('POST /request, override rules and requester choices', () => {
  async function requestWithRule(permissions: number) {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const requester = await userRepo.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });
    requester.permissions = permissions;
    await userRepo.save(requester);

    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 1,
        rootFolder: '/rule',
        profileId: 7,
        tags: '2',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    return agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88010,
      serverId: 1,
      rootFolder: '/chosen',
      tags: [],
    });
  }

  it('keeps what an advanced requester sets and fills the rest from the rule', async () => {
    const res = await requestWithRule(
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen');
    assert.strictEqual(res.body.profileId, 7);
    assert.deepStrictEqual(res.body.tags, []);
  });

  it('keeps what a request manager sets and fills the rest from the rule', async (t) => {
    // Manage Requests auto-approves; keep it from calling Radarr
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    const res = await requestWithRule(
      Permission.REQUEST | Permission.MANAGE_REQUESTS
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen');
    assert.strictEqual(res.body.profileId, 7);
    assert.deepStrictEqual(res.body.tags, []);
  });

  it('applies the rule over what a regular requester sets', async () => {
    const res = await requestWithRule(Permission.REQUEST);

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/rule');
  });
});

describe('POST /request, advanced options', () => {
  it('ignores advanced options on a movie request from a regular requester', async () => {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }, { id: 2 }]);
    getSettings().sonarr = [];

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88020,
      ...movieOptions,
    });

    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.deepStrictEqual(storedOptions(saved), noOptions);
  });

  it('ignores advanced options on a series request from a regular requester', async () => {
    configureSonarr([{ id: 1, isDefault: true, is4k: false }, { id: 2 }]);
    getSettings().radarr = [];

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88021,
      seasons: [1],
      ...tvOptions,
    });

    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.deepStrictEqual(storedOptions(saved), noOptions);
  });

  it('ignores a 4K server and its options on a non-4K request', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: true, is4k: true },
    ]);
    getSettings().sonarr = [];
    await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88022,
      is4k: false,
      ...movieOptions,
    });

    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.deepStrictEqual(storedOptions(saved), noOptions);
  });

  it('keeps advanced options from an advanced requester', async () => {
    configureSonarr([{ id: 1, isDefault: true, is4k: false }, { id: 2 }]);
    getSettings().radarr = [];
    await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88023,
      seasons: [1],
      ...tvOptions,
    });

    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.deepStrictEqual(storedOptions(saved), tvOptions);
  });

  it('keeps advanced options when the serverId is null', async () => {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];
    await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88024,
      ...movieOptions,
      serverId: null,
    });

    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.deepStrictEqual(storedOptions(saved), {
      ...movieOptions,
      serverId: null,
      languageProfileId: null,
    });
  });
});

describe('POST /request, service default normalisation', () => {
  async function requestAsAdvanced(
    body: Record<string, unknown>,
    radarr: Partial<RadarrSettings>
  ) {
    configureRadarr([{ id: 1, ...radarr }]);
    await seedUser('demo@seerr.dev', {
      permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    return agent.post('/request').send({ mediaType: MediaType.MOVIE, ...body });
  }

  it('does not store values that match the service defaults', async () => {
    const res = await requestAsAdvanced(
      {
        mediaId: 88020,
        serverId: 1,
        rootFolder: '/movies',
        profileId: 4,
        tags: [9],
      },
      { activeDirectory: '/movies', activeProfileId: 4, tags: [9] }
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
    assert.strictEqual(res.body.profileId, null);
    assert.strictEqual(res.body.tags, null);
  });

  it('fills the fields an advanced requester did not send from the rule', async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 1,
        rootFolder: '/rule',
        profileId: 7,
      })
    );

    const res = await requestAsAdvanced({ mediaId: 88022, serverId: 1 }, {});

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/rule');
    assert.strictEqual(res.body.profileId, 7);
  });

  it('keeps a default sent over a rule through an edit', async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({ radarrServiceId: 1, rootFolder: '/rule' })
    );

    const res = await requestAsAdvanced(
      { mediaId: 88023, serverId: 1, rootFolder: '/movies' },
      {}
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/movies');

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const edit = await admin.put(`/request/${res.body.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 1,
      rootFolder: '/movies',
    });

    assert.strictEqual(edit.status, 200);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.strictEqual(saved.rootFolder, '/movies');
  });

  it('adds rule tags to the server default tags for a regular requester', async () => {
    configureRadarr([{ id: 1, tags: [1] }]);
    await getRepository(OverrideRule).save(
      new OverrideRule({ radarrServiceId: 1, tags: '2' })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88024,
    });

    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.body.tags, [1, 2]);
  });

  it('adds rule tags to the anime tags for an anime series', async () => {
    configureSonarr([{ id: 1, tags: [1], animeTags: [5] }]);
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId, [ANIME_KEYWORD_ID]);
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 1,
        keywords: String(ANIME_KEYWORD_ID),
        tags: '2',
      })
    );

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88025,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.body.tags, [5, 2]);
  });
});

describe('DELETE /request/:requestId, orphaned season status reset', () => {
  // Seeding an approved request sends it to any configured Sonarr
  beforeEach(() => {
    getSettings().sonarr = [];
  });

  async function seedTvShow(
    tmdbId: number,
    seasons: Partial<Season>[]
  ): Promise<Media> {
    const mediaRepo = getRepository(Media);

    return mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        seasons: seasons.map((season) => new Season(season)),
      })
    );
  }

  async function seedTvRequest(
    media: Media,
    seasonNumbers: number[]
  ): Promise<MediaRequest> {
    const userRepo = getRepository(User);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    return requestRepo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: false,
        seasons: seasonNumbers.map(
          (seasonNumber) =>
            new SeasonRequest({
              seasonNumber,
              status: MediaRequestStatus.APPROVED,
            })
        ),
      })
    );
  }

  it('resets a request-covered PROCESSING season to UNKNOWN so it can be re-requested', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99101, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({
      where: { id: media.id },
    });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.UNKNOWN);

    const friend = await loginAs('demo@seerr.dev', 'test1234');
    const reRequest = await friend.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 99101,
      seasons: [1],
    });
    assert.strictEqual(reRequest.status, 201);
  });

  it('does not touch PROCESSING seasons the deleted request did not cover', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99102, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
      { seasonNumber: 2, status: MediaStatus.PROCESSING },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    const seasonOne = updated.seasons.find((s) => s.seasonNumber === 1);
    const seasonTwo = updated.seasons.find((s) => s.seasonNumber === 2);
    assert.strictEqual(seasonOne?.status, MediaStatus.UNKNOWN);
    assert.strictEqual(seasonTwo?.status, MediaStatus.PROCESSING);
  });

  it('keeps a season PROCESSING while another active request still covers it', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99103, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
    ]);
    const firstRequest = await seedTvRequest(media, [1]);
    await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${firstRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
  });

  it('leaves season status4k untouched when deleting a non-4K request', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99104, [
      {
        seasonNumber: 1,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.PROCESSING,
      },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.UNKNOWN);
    assert.strictEqual(updated.seasons[0].status4k, MediaStatus.PROCESSING);
  });
});
