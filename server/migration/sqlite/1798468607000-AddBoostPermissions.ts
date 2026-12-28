import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBoostPermissions1798468607000 implements MigrationInterface {
  name = 'AddBoostPermissions1798468607000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN "boostPermissions" integer NOT NULL DEFAULT (0)`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "boostPermissions"`
    );
  }
}
