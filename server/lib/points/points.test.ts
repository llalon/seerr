import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
  RequestBoostStatus,
} from '@server/constants/media';
import {
  PointSourceType,
  PointTransactionType,
} from '@server/constants/points';
import dataSource from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { RequestBoost } from '@server/entity/RequestBoost';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { AddRequestBoost1798404486000 } from '@server/migration/sqlite/1798404486000-AddRequestBoost';
import { AddPointTransaction1798468607001 } from '@server/migration/sqlite/1798468607001-AddPointTransaction';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DataSource } from 'typeorm';
import { defaultPointsSettings } from './config';
import pointsService from './index';

setupTestDb();

beforeEach(() => {
  getSettings().points = { ...defaultPointsSettings };
});
afterEach(() => {
  getSettings().points = { ...defaultPointsSettings };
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
    getSettings().points.requestCost = 20;
    await pointsService.refund(charge.sourceAttemptId, dataSource.manager);
    await pointsService.refund(charge.sourceAttemptId, dataSource.manager);
    assert.equal(await pointsService.getBalance(2), 0);
    assert.equal((await pointsService.getTransactions(2)).pageInfo.results, 2);
  });

  it('does not charge free requests or create unearned refunds', async () => {
    getSettings().points.requestCost = 0;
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

  it('charges new requests and boosts at their configured prices', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    getSettings().points.requestCost = 12;
    getSettings().points.boostCost = 7;

    const request = await seedRequest();
    assert.equal(await pointsService.getBalance(2), -12);
    await dataSource.getRepository(RequestBoost).save(
      new RequestBoost({
        request,
        media: request.media,
        requestedBy: request.requestedBy,
        isSuperBoost: false,
        is4k: false,
        status: RequestBoostStatus.PENDING,
        pointsAttemptId: 'boost-attempt',
      })
    );
    assert.equal(await pointsService.getBalance(2), -19);
  });

  it('refunds pending charges when their media is removed through a cascade', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await seedRequest();
    await dataSource.getRepository(RequestBoost).save(
      new RequestBoost({
        request,
        media: request.media,
        requestedBy: request.requestedBy,
        status: RequestBoostStatus.PENDING,
        pointsAttemptId: 'pending-boost',
      })
    );
    assert.equal(await pointsService.getBalance(2), -15);
    await dataSource.getRepository(Media).remove(request.media);
    assert.equal(await pointsService.getBalance(2), 0);
    assert.equal((await pointsService.getTransactions(2)).pageInfo.results, 4);
  });

  it('does not refund an approved request when it is removed, but refunds its pending boost', async (t) => {
    t.mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await seedRequest();
    await dataSource
      .getRepository(MediaRequest)
      .update(request.id, { status: MediaRequestStatus.APPROVED });
    await dataSource.getRepository(RequestBoost).save(
      new RequestBoost({
        request,
        media: request.media,
        requestedBy: request.requestedBy,
        status: RequestBoostStatus.PENDING,
        pointsAttemptId: 'pending-boost',
      })
    );
    const approved = await dataSource
      .getRepository(MediaRequest)
      .findOneByOrFail({ id: request.id });
    assert.equal(await pointsService.getBalance(2), -15);
    await dataSource.getRepository(MediaRequest).remove(approved);
    assert.equal(await pointsService.getBalance(2), -10);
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
  it('creates the Boost table with a required attempt ID and a separate ledger', async () => {
    const db = await new DataSource({
      type: 'sqlite',
      database: ':memory:',
    }).initialize();
    try {
      const runner = db.createQueryRunner();
      const boostMigration = new AddRequestBoost1798404486000();
      await boostMigration.up(runner);
      const migration = new AddPointTransaction1798468607001();
      await migration.up(runner);
      assert.equal(await runner.hasTable('point_transaction'), true);
      assert.equal(
        (await runner.getTable('request_boost'))?.findColumnByName(
          'pointsAttemptId'
        )?.isNullable,
        false
      );
      await migration.down(runner);
      assert.equal(await runner.hasTable('point_transaction'), false);
      assert.equal(
        await runner.hasColumn('request_boost', 'pointsAttemptId'),
        true
      );
      await boostMigration.down(runner);
      assert.equal(await runner.hasTable('request_boost'), false);
      await runner.release();
    } finally {
      await db.destroy();
    }
  });
});
