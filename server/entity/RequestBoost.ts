import { RequestBoostStatus } from '@server/constants/media';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { DbAwareColumn, resolveDbType } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity()
@Unique(['media', 'is4k'])
export class RequestBoost {
  @PrimaryGeneratedColumn()
  public id: number;

  @ManyToOne(() => Media, { nullable: false, onDelete: 'CASCADE' })
  public media: Media;

  @Column({ default: false })
  public is4k: boolean;

  @Column({ default: false })
  public isSuperBoost: boolean;

  @Column({ type: 'varchar', nullable: true })
  public pointsAttemptId: string | null;

  @ManyToOne(() => MediaRequest, { nullable: false, onDelete: 'CASCADE' })
  @Index()
  public request: MediaRequest;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @Index()
  public requestedBy: User;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @Index()
  public reviewedBy: User | null;

  @DbAwareColumn({ type: 'datetime', nullable: true })
  public reviewedAt: Date | null;

  @Column({ type: 'integer', default: RequestBoostStatus.PENDING })
  @Index()
  public status: RequestBoostStatus;

  // Both IDs can stay null while the media request is waiting to reach Radarr or Sonarr.
  @Column({ type: 'integer', nullable: true })
  public serviceId: number | null;

  @Column({ type: 'integer', nullable: true })
  public externalServiceId: number | null;

  @DbAwareColumn({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  public createdAt: Date;

  @UpdateDateColumn({
    type: resolveDbType('datetime'),
    default: () => 'CURRENT_TIMESTAMP',
  })
  public updatedAt: Date;

  constructor(init?: Partial<RequestBoost>) {
    Object.assign(this, init);
  }
}
