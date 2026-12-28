import { RequestBoostStatus } from '@server/constants/media';
import { RequestBoost } from '@server/entity/RequestBoost';
import { applyRequestBoost } from '@server/lib/requestBoostTags';
import logger from '@server/logger';
import type {
  EntitySubscriberInterface,
  InsertEvent,
  QueryRunner,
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

  public afterInsert(event: InsertEvent<RequestBoost>): void {
    this.onApproval(event.entity, event.queryRunner);
  }

  public afterUpdate(event: UpdateEvent<RequestBoost>): void {
    this.onApproval(event.entity, event.queryRunner);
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
