import { DbAwareColumn } from '@server/utils/DbColumnHelper';
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum PointTransactionType {
  GRANT = 'grant',
  DEDUCTION = 'deduction',
  CHARGE = 'charge',
  REFUND = 'refund',
}

export enum PointSourceType {
  REQUEST = 'request',
  BOOST = 'boost',
  SUPER_BOOST = 'superBoost',
}

@Entity()
@Index('IDX_point_transaction_user', ['userId', 'id'])
@Index('IDX_point_transaction_source', ['sourceType', 'sourceId'])
export class PointTransaction {
  @PrimaryGeneratedColumn()
  public id: number;

  // Keep historical identifiers even if the referenced records are deleted.
  @Column({ type: 'integer' })
  public userId: number;

  @Column({ type: 'integer' })
  public amount: number;

  @Column({ type: 'varchar' })
  public type: PointTransactionType;

  @Column({ type: 'varchar', nullable: true })
  public sourceType: PointSourceType | null;

  @Column({ type: 'integer', nullable: true })
  public sourceId: number | null;

  @Index('UQ_point_transaction_attempt', { unique: true })
  @Column({ type: 'varchar', nullable: true })
  public sourceAttemptId: string | null;

  @Index('UQ_point_transaction_refund', { unique: true })
  @Column({ type: 'integer', nullable: true })
  public refundOfId: number | null;

  @Column({ type: 'integer', nullable: true })
  public createdBy: number | null;

  @Column({ type: 'varchar', nullable: true })
  public description: string | null;

  @DbAwareColumn({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  public createdAt: Date;
}
