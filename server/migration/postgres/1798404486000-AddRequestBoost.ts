import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRequestBoost1798404486000 implements MigrationInterface {
  name = 'AddRequestBoost1798404486000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "request_boost" (
      "id" SERIAL NOT NULL,
      "is4k" boolean NOT NULL DEFAULT false,
      "isSuperBoost" boolean NOT NULL DEFAULT false,
      "pointsAttemptId" varchar NOT NULL,
      "reviewedAt" TIMESTAMP WITH TIME ZONE,
      "status" integer NOT NULL DEFAULT '1',
      "serviceId" integer,
      "externalServiceId" integer,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "mediaId" integer NOT NULL,
      "requestId" integer NOT NULL,
      "requestedById" integer NOT NULL,
      "reviewedById" integer,
      CONSTRAINT "UQ_32039b390f8ec1a9bcae41378b9" UNIQUE ("mediaId", "is4k"),
      CONSTRAINT "FK_907d5704b1aa4c41d21af3c9648" FOREIGN KEY ("mediaId") REFERENCES "media" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT "FK_ca886ae08eee94304ee2addfcd9" FOREIGN KEY ("requestId") REFERENCES "media_request" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT "FK_c0410ac81b72476d610fef5329f" FOREIGN KEY ("requestedById") REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT "FK_0610eb78f7bcb97bcb22899c60f" FOREIGN KEY ("reviewedById") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
      CONSTRAINT "PK_c6f6d91df8466e6320a5605f506" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_ca886ae08eee94304ee2addfcd" ON "request_boost" ("requestId")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c0410ac81b72476d610fef5329" ON "request_boost" ("requestedById")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0610eb78f7bcb97bcb22899c60" ON "request_boost" ("reviewedById")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_40043548adcb99da4edfdbeec3" ON "request_boost" ("status")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "request_boost"`);
  }
}
