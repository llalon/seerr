import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
  RequestBoostStatus,
} from '@server/constants/media';
import dataSource from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import {
  PointSourceType,
  PointTransactionType,
} from '@server/entity/PointTransaction';
import { RequestBoost } from '@server/entity/RequestBoost';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { AddPointTransaction1798468607001 } from '@server/migration/sqlite/1798468607001-AddPointTransaction';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DataSource } from 'typeorm';
import { defaultPointsSettings } from './config';
import pointsService, { getPointsSettings } from './index';

setupTestDb();

beforeEach(() => {
  getSettings().main.points = { ...defaultPointsSettings };
});
afterEach(() => {
  getSettings().main.points = { ...defaultPointsSettings };
});

const charge = {
  userId: 2,
  sourceType: PointSourceType.REQUEST,
  sourceId: 10,
  sourceAttemptId: 'request:10',
};

describe('points ledger', () => {
  it('allows overdrafts and manual signed adjustments', async () => {
    assert.equal(await pointsService.getBalance(2), 0);
    await pointsService.adjust(2, -15, 1);
    await pointsService.adjust(2, 5, 1, 'Award');
    assert.equal(await pointsService.getBalance(2), -10);
    assert.equal(await pointsService.getBalance(1), 0);
    const { results, pageInfo } = await pointsService.getTransactions(2);
    assert.equal(pageInfo.results, 2);
    assert.equal(results[0].type, PointTransactionType.GRANT);
    assert.equal(results[1].type, PointTransactionType.DEDUCTION);
  });

  it('returns Seerr-style pagination without exposing internal charge keys', async () => {
    await pointsService.adjust(2, 5, 1);
    await pointsService.charge(charge, dataSource.manager);
    const first = await pointsService.getTransactions(2, 0, 1);
    assert.deepEqual(first.pageInfo, {
      pages: 2,
      page: 1,
      results: 2,
      pageSize: 1,
    });
    assert.equal(first.results[0].type, PointTransactionType.CHARGE);
    assert.ok(!('sourceAttemptId' in first.results[0]));
    const second = await pointsService.getTransactions(2, 1, 1);
    assert.equal(second.pageInfo.page, 2);
    assert.equal(second.results[0].type, PointTransactionType.GRANT);
  });

  it('charges and refunds only once, using the original payer and amount', async () => {
    await pointsService.charge(charge, dataSource.manager);
    await pointsService.charge(charge, dataSource.manager);
    assert.equal(await pointsService.getBalance(2), -10);
    getSettings().main.points.requestCost = 20;
    await pointsService.refund(charge.sourceAttemptId, dataSource.manager);
    await pointsService.refund(charge.sourceAttemptId, dataSource.manager);
    assert.equal(await pointsService.getBalance(2), 0);
    assert.equal((await pointsService.getTransactions(2)).pageInfo.results, 2);
  });

  it('does not charge free requests or create unearned refunds', async () => {
    getSettings().main.points.requestCost = 0;
    await pointsService.charge(charge, dataSource.manager);
    await pointsService.refund(charge.sourceAttemptId, dataSource.manager);
    assert.equal((await pointsService.getTransactions(2)).pageInfo.results, 0);
  });

  it('rolls back charges with the enclosing transaction', async () => {
    await assert.rejects(
      dataSource.transaction(async (manager) => {
        await pointsService.charge(charge, manager);
        throw new Error('rollback');
      }),
      /rollback/
    );
    assert.equal(await pointsService.getBalance(2), 0);
  });
});

describe('points request and boost lifecycle', () => {
  it('charges a pending request, preserves the original payer and refunds it on decline', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await seedRequest();
    assert.equal(await pointsService.getBalance(2), -10);
    request.requestedBy = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: 1 });
    await dataSource.getRepository(MediaRequest).save(request);
    request.status = MediaRequestStatus.DECLINED;
    await dataSource.getRepository(MediaRequest).save(request);
    assert.equal(await pointsService.getBalance(2), 0);
    assert.equal(await pointsService.getBalance(1), 0);
  });

  it('refunds a cancelled request', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await seedRequest();
    await dataSource.getRepository(MediaRequest).remove(request);
    assert.equal(await pointsService.getBalance(2), 0);
    assert.equal((await pointsService.getTransactions(2)).pageInfo.results, 2);
  });

  it('charges new requests and boosts even with a legacy disabled setting', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    Object.assign(getSettings().main.points, { enabled: false });
    assert.deepEqual(getPointsSettings(), defaultPointsSettings);

    const request = await seedRequest();
    assert.equal(await pointsService.getBalance(2), -10);
    await dataSource.getRepository(RequestBoost).save(
      new RequestBoost({
        request,
        media: request.media,
        requestedBy: request.requestedBy,
        isSuperBoost: false,
        is4k: false,
        status: RequestBoostStatus.PENDING,
        pointsAttemptId: 'legacy-disabled-boost',
      })
    );
    assert.equal(await pointsService.getBalance(2), -15);
  });

  it('charges the full upgraded boost, refunds the prior pending attempt and refunds the upgrade on decline', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await seedRequest();
    const repo = dataSource.getRepository(RequestBoost);
    const boost = await repo.save(
      new RequestBoost({
        request,
        media: request.media,
        requestedBy: request.requestedBy,
        isSuperBoost: false,
        is4k: false,
        status: RequestBoostStatus.PENDING,
        pointsAttemptId: 'boost-attempt-one',
      })
    );
    assert.equal(await pointsService.getBalance(2), -15);
    boost.isSuperBoost = true;
    boost.pointsAttemptId = 'boost-attempt-two';
    boost.requestedBy = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: 1 });
    await repo.save(boost);
    assert.equal(await pointsService.getBalance(2), -10);
    assert.equal(await pointsService.getBalance(1), -15);
    boost.status = RequestBoostStatus.DECLINED;
    await repo.save(boost);
    assert.equal(await pointsService.getBalance(1), 0);
    boost.status = RequestBoostStatus.PENDING;
    boost.pointsAttemptId = 'boost-attempt-three';
    await repo.save(boost);
    assert.equal(await pointsService.getBalance(1), -15);
    await repo.remove(boost);
    assert.equal(await pointsService.getBalance(1), 0);
  });
});

async function seedRequest() {
  const requestedBy = await dataSource
    .getRepository(User)
    .findOneByOrFail({ id: 2 });
  const media = await dataSource.getRepository(Media).save(
    new Media({
      tmdbId: 12345,
      mediaType: MediaType.MOVIE,
      status: MediaStatus.UNKNOWN,
      status4k: MediaStatus.UNKNOWN,
    })
  );
  return dataSource.getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.MOVIE,
      media,
      requestedBy,
      status: MediaRequestStatus.PENDING,
      is4k: false,
    })
  );
}

describe('points sqlite migration', () => {
  it('creates and reverses the ledger and Boost attempt column', async () => {
    const db = await new DataSource({
      type: 'sqlite',
      database: ':memory:',
    }).initialize();
    try {
      const runner = db.createQueryRunner();
      await runner.query(
        'CREATE TABLE "request_boost" ("id" integer PRIMARY KEY)'
      );
      const migration = new AddPointTransaction1798468607001();
      await migration.up(runner);
      assert.equal(await runner.hasTable('point_transaction'), true);
      assert.equal(
        await runner.hasColumn('request_boost', 'pointsAttemptId'),
        true
      );
      await migration.down(runner);
      assert.equal(await runner.hasTable('point_transaction'), false);
      assert.equal(
        await runner.hasColumn('request_boost', 'pointsAttemptId'),
        false
      );
      await runner.release();
    } finally {
      await db.destroy();
    }
  });
});
