import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPointTransaction1798468607001 implements MigrationInterface {
  name = 'AddPointTransaction1798468607001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "request_boost" ADD COLUMN "pointsAttemptId" varchar'
    );
    // Assign existing Boosts an attempt ID without creating a points charge.
    await queryRunner.query(
      `UPDATE "request_boost" SET "pointsAttemptId" = 'boost:' || CAST("id" AS varchar)`
    );
    await queryRunner.query(
      'ALTER TABLE "request_boost" ALTER COLUMN "pointsAttemptId" SET NOT NULL'
    );
    await queryRunner.query(`CREATE TABLE "point_transaction" (
      "id" SERIAL NOT NULL,
      "userId" integer NOT NULL,
      "amount" integer NOT NULL,
      "type" varchar NOT NULL,
      "sourceType" varchar,
      "sourceId" integer,
      "sourceAttemptId" varchar,
      "refundOfId" integer,
      "createdBy" integer,
      "description" varchar,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PK_b56b792bcf7f60a32758005caf7" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(
      'CREATE INDEX "IDX_point_transaction_user" ON "point_transaction" ("userId", "id")'
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_point_transaction_source" ON "point_transaction" ("sourceType", "sourceId")'
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_point_transaction_attempt" ON "point_transaction" ("sourceAttemptId")'
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_point_transaction_refund" ON "point_transaction" ("refundOfId")'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "point_transaction"');
    await queryRunner.query(
      'ALTER TABLE "request_boost" DROP COLUMN "pointsAttemptId"'
    );
  }
}
