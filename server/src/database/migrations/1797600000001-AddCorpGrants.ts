import { MigrationInterface, QueryRunner } from 'typeorm';

/** 军团级授权：officer/director 授权记录与审计轨迹 */
export class AddCorpGrants1797600000001 implements MigrationInterface {
  name = 'AddCorpGrants1797600000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "corp_grants" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "userId" integer NOT NULL,
        "orgId" integer NOT NULL,
        "characterId" integer NOT NULL,
        "level" varchar NOT NULL DEFAULT ('officer'),
        "includeAlliance" boolean NOT NULL DEFAULT (0),
        "scopesSnapshot" text,
        "verifiedRoles" text,
        "status" varchar NOT NULL DEFAULT ('active'),
        "verifiedAt" datetime,
        "expiresAt" datetime,
        "revokedAt" datetime,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "UQ_corp_grants_user_org" UNIQUE ("userId", "orgId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_corp_grants_user" ON "corp_grants" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_corp_grants_org" ON "corp_grants" ("orgId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "corp_grant_audits" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "userId" integer NOT NULL,
        "orgId" integer NOT NULL,
        "characterId" integer,
        "action" varchar NOT NULL,
        "level" varchar,
        "success" boolean NOT NULL DEFAULT (1),
        "detail" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_corp_grant_audits_user" ON "corp_grant_audits" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_corp_grant_audits_org" ON "corp_grant_audits" ("orgId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_corp_grant_audits_org"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_corp_grant_audits_user"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "corp_grant_audits"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_corp_grants_org"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_corp_grants_user"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "corp_grants"`);
  }
}
