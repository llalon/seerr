import {
  MediaRequestStatus,
  RequestBoostStatus,
} from '@server/constants/media';
import dataSource from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import {
  PointSourceType,
  PointTransaction,
  PointTransactionType,
} from '@server/entity/PointTransaction';
import { RequestBoost } from '@server/entity/RequestBoost';
import type {
  PointTransactionResponse,
  PointsTransactionsResponse,
} from '@server/interfaces/api/pointsInterfaces';
import { getSettings } from '@server/lib/settings';
import type { EntityManager } from 'typeorm';
import { MAX_POINTS, defaultPointsSettings } from './config';

interface Charge {
  userId: number;
  sourceType: PointSourceType;
  sourceId: number;
  sourceAttemptId: string;
  createdBy?: number;
}

export function getPointsSettings() {
  const { requestCost, boostCost, superBoostCost } =
    getSettings().main.points ?? defaultPointsSettings;
  return { requestCost, boostCost, superBoostCost };
}

export function requestAttemptId(requestId: number) {
  return `request:${requestId}`;
}

function toTransactionResponse(
  entry: PointTransaction
): PointTransactionResponse {
  return {
    id: entry.id,
    userId: entry.userId,
    amount: entry.amount,
    type: entry.type,
    sourceType: entry.sourceType ?? null,
    sourceId: entry.sourceId ?? null,
    refundOfId: entry.refundOfId ?? null,
    createdBy: entry.createdBy ?? null,
    description: entry.description ?? null,
    createdAt: entry.createdAt,
  };
}

class PointsService {
  public async getBalance(userId: number, manager = dataSource.manager) {
    const result = await manager
      .getRepository(PointTransaction)
      .createQueryBuilder('entry')
      .select('COALESCE(SUM(entry.amount), 0)', 'balance')
      .where('entry.userId = :userId', { userId })
      .getRawOne<{ balance: string | number }>();
    return Number(result?.balance ?? 0);
  }

  public async getTransactions(
    userId: number,
    skip = 0,
    take = 25
  ): Promise<PointsTransactionsResponse> {
    const [results, total] = await dataSource.manager
      .getRepository(PointTransaction)
      .findAndCount({
        where: { userId },
        order: { id: 'DESC' },
        skip,
        take,
      });
    return {
      results: results.map(toTransactionResponse),
      pageInfo: {
        pages: Math.ceil(total / take),
        page: Math.floor(skip / take) + 1,
        results: total,
        pageSize: take,
      },
    };
  }

  public async adjust(
    userId: number,
    amount: number,
    createdBy: number,
    description?: string
  ) {
    if (
      !Number.isInteger(amount) ||
      amount === 0 ||
      Math.abs(amount) > MAX_POINTS
    ) {
      throw new RangeError('Invalid points adjustment.');
    }
    const transaction = await dataSource.manager
      .getRepository(PointTransaction)
      .save({
        userId,
        amount,
        type:
          amount > 0
            ? PointTransactionType.GRANT
            : PointTransactionType.DEDUCTION,
        createdBy,
        description,
      });
    return toTransactionResponse(transaction);
  }

  public async chargeRequest(request: MediaRequest, manager: EntityManager) {
    if (
      request.status !== MediaRequestStatus.PENDING &&
      request.status !== MediaRequestStatus.APPROVED
    )
      return;
    await this.charge(
      {
        userId: request.requestedBy.id,
        sourceType: PointSourceType.REQUEST,
        sourceId: request.id,
        sourceAttemptId: requestAttemptId(request.id),
        createdBy: request.modifiedBy?.id,
      },
      manager
    );
  }

  public async chargeBoost(
    boost: Partial<RequestBoost>,
    manager: EntityManager
  ) {
    if (!boost.pointsAttemptId || !boost.id || !boost.requestedBy?.id) return;
    await this.charge(
      {
        userId: boost.requestedBy.id,
        sourceType: boost.isSuperBoost
          ? PointSourceType.SUPER_BOOST
          : PointSourceType.BOOST,
        sourceId: boost.id,
        sourceAttemptId: boost.pointsAttemptId,
        createdBy: boost.requestedBy.id,
      },
      manager
    );
  }

  public async refundPendingRequest(
    request: MediaRequest,
    manager: EntityManager,
    createdBy?: number
  ) {
    if (request.status === MediaRequestStatus.PENDING) {
      await this.refund(requestAttemptId(request.id), manager, createdBy);
    }
  }

  public async refundPendingBoost(
    boost: Partial<RequestBoost>,
    manager: EntityManager,
    createdBy?: number
  ) {
    if (boost.status === RequestBoostStatus.PENDING && boost.pointsAttemptId) {
      await this.refund(boost.pointsAttemptId, manager, createdBy);
    }
  }

  public async refundRemovedRequest(
    request: MediaRequest,
    manager: EntityManager
  ) {
    await this.refundPendingRequest(request, manager);
    // Removing a request also removes its boosts via the foreign key.
    const boosts = await manager.getRepository(RequestBoost).find({
      where: {
        request: { id: request.id },
        status: RequestBoostStatus.PENDING,
      },
      loadEagerRelations: false,
    });
    for (const boost of boosts) await this.refundPendingBoost(boost, manager);
  }

  public async refundRemovedMedia(mediaId: number, manager: EntityManager) {
    const requests = await manager.getRepository(MediaRequest).find({
      where: { media: { id: mediaId }, status: MediaRequestStatus.PENDING },
      loadEagerRelations: false,
    });
    for (const request of requests)
      await this.refundPendingRequest(request, manager);
    const boosts = await manager.getRepository(RequestBoost).find({
      where: { media: { id: mediaId }, status: RequestBoostStatus.PENDING },
      loadEagerRelations: false,
    });
    for (const boost of boosts) await this.refundPendingBoost(boost, manager);
  }

  public async charge(charge: Charge, manager: EntityManager) {
    const settings = getPointsSettings();
    const cost = {
      [PointSourceType.REQUEST]: settings.requestCost,
      [PointSourceType.BOOST]: settings.boostCost,
      [PointSourceType.SUPER_BOOST]: settings.superBoostCost,
    }[charge.sourceType];
    if (!cost) return;

    // The unique submission key makes a repeated charge a no-op even across processes.
    await manager
      .createQueryBuilder()
      .insert()
      .into(PointTransaction)
      .values({ ...charge, amount: -cost, type: PointTransactionType.CHARGE })
      .orIgnore()
      .execute();
  }

  public async refund(
    sourceAttemptId: string,
    manager: EntityManager,
    createdBy?: number
  ) {
    // Refund the original charge, even if prices have changed.
    const charge = await manager.getRepository(PointTransaction).findOneBy({
      sourceAttemptId,
      type: PointTransactionType.CHARGE,
    });
    if (!charge) return;
    await manager
      .createQueryBuilder()
      .insert()
      .into(PointTransaction)
      .values({
        userId: charge.userId,
        amount: -charge.amount,
        type: PointTransactionType.REFUND,
        sourceType: charge.sourceType,
        sourceId: charge.sourceId,
        refundOfId: charge.id,
        createdBy,
      })
      .orIgnore()
      .execute();
  }
}

export default new PointsService();
