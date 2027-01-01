import { RequestBoostStatus } from '@server/constants/media';
import { RequestBoost } from '@server/entity/RequestBoost';
import pointsService from '@server/lib/points';
import { applyRequestBoost } from '@server/lib/requestBoostTags';
import logger from '@server/logger';
import type {
  EntitySubscriberInterface,
  InsertEvent,
  QueryRunner,
  RemoveEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  TransactionStartEvent,
  UpdateEvent,
} from 'typeorm';
import { EventSubscriber } from 'typeorm';

@EventSubscriber()
export class RequestBoostSubscriber implements EntitySubscriberInterface<RequestBoost> {
  private readonly transactions = new WeakMap<QueryRunner, Set<number>[]>();

  public listenTo() {
    return RequestBoost;
  }

  public async afterInsert(event: InsertEvent<RequestBoost>): Promise<void> {
    await pointsService.chargeBoost(event.entity, event.manager);
    this.onApproval(event.entity, event.queryRunner);
  }

  public async beforeUpdate(event: UpdateEvent<RequestBoost>): Promise<void> {
    const previous = event.databaseEntity;
    if (
      previous?.status === RequestBoostStatus.PENDING &&
      (event.entity?.status === RequestBoostStatus.DECLINED ||
        event.updatedColumns.some(
          (column) => column.propertyName === 'pointsAttemptId'
        ))
    ) {
      await pointsService.refundPendingBoost(
        previous,
        event.manager,
        event.entity?.reviewedBy?.id
      );
    }
  }

  public async afterUpdate(event: UpdateEvent<RequestBoost>): Promise<void> {
    if (
      event.entity &&
      event.updatedColumns.some(
        (column) => column.propertyName === 'pointsAttemptId'
      )
    ) {
      await pointsService.chargeBoost(
        event.entity as RequestBoost,
        event.manager
      );
    }
    this.onApproval(event.entity, event.queryRunner);
  }

  public async beforeRemove(event: RemoveEvent<RequestBoost>): Promise<void> {
    const boost = event.databaseEntity ?? event.entity;
    if (boost) await pointsService.refundPendingBoost(boost, event.manager);
  }

  public afterTransactionStart({ queryRunner }: TransactionStartEvent): void {
    const scopes = this.transactions.get(queryRunner) ?? [];
    scopes.push(new Set());
    this.transactions.set(queryRunner, scopes);
  }

  public afterTransactionCommit({ queryRunner }: TransactionCommitEvent): void {
    const scopes = this.transactions.get(queryRunner);
    const ids = scopes?.pop();
    const parent = scopes?.at(-1);
    if (parent) {
      ids?.forEach((id) => parent.add(id));
    } else {
      this.transactions.delete(queryRunner);
      ids?.forEach((id) => this.sendTag(id));
    }
  }

  public afterTransactionRollback({
    queryRunner,
  }: TransactionRollbackEvent): void {
    const scopes = this.transactions.get(queryRunner);
    scopes?.pop();
    if (!scopes?.length) this.transactions.delete(queryRunner);
  }

  private onApproval(
    boost: Partial<RequestBoost> | undefined,
    queryRunner: QueryRunner
  ): void {
    if (!boost?.id || boost.status !== RequestBoostStatus.APPROVED) return;
    const scope = this.transactions.get(queryRunner)?.at(-1);
    if (scope) {
      scope.add(boost.id);
    } else {
      this.sendTag(boost.id);
    }
  }

  private sendTag(boostId: number): void {
    // Run outside the save so the response does not wait for Radarr or Sonarr.
    void applyRequestBoost(boostId).catch((error) => {
      logger.error('Could not process the approved boost', {
        label: 'Request Boost',
        boostId,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
