import { MigrationInterface, QueryRunner } from 'typeorm';

/** 拆分个人/军团 token：按 scope 勾选结果独立存储与刷新 */
export class AddEveAccountTokens1797600000002 implements MigrationInterface {
  name = 'AddEveAccountTokens1797600000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "eve_account_tokens" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "accountId" integer NOT NULL,
        "kind" varchar NOT NULL DEFAULT ('personal'),
        "scopes" text,
        "accessToken" text,
        "refreshToken" text,
        "tokenExpiresAt" datetime,
        "status" varchar NOT NULL DEFAULT ('active'),
        "tokenEncrypted" boolean NOT NULL DEFAULT (0),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "UQ_eve_account_tokens_account_kind" UNIQUE ("accountId", "kind")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_eve_account_tokens_account" ON "eve_account_tokens" ("accountId")`);

    // 兼容旧数据：现有 token 先作为 personal 记录；若含军团 scope，同时复制为 corp 记录
    await queryRunner.query(`
      INSERT OR IGNORE INTO "eve_account_tokens"
        ("accountId", "kind", "scopes", "accessToken", "refreshToken", "tokenExpiresAt", "status", "tokenEncrypted", "createdAt", "updatedAt")
      SELECT "id", 'personal', "scopes", "accessToken", "refreshToken", "tokenExpiresAt", 'active', "tokenEncrypted", datetime('now'), datetime('now')
      FROM "eve_accounts" WHERE "accessToken" IS NOT NULL
    `);
    await queryRunner.query(`
      INSERT OR IGNORE INTO "eve_account_tokens"
        ("accountId", "kind", "scopes", "accessToken", "refreshToken", "tokenExpiresAt", "status", "tokenEncrypted", "createdAt", "updatedAt")
      SELECT "id", 'corp', "scopes", "accessToken", "refreshToken", "tokenExpiresAt", 'active', "tokenEncrypted", datetime('now'), datetime('now')
      FROM "eve_accounts"
      WHERE "accessToken" IS NOT NULL AND (
        COALESCE("scopes", '') LIKE '%read_corporation%'
        OR COALESCE("scopes", '') LIKE '%read_divisions%'
        OR COALESCE("scopes", '') LIKE '%read_structures%'
        OR COALESCE("scopes", '') LIKE '%track_members%'
        OR COALESCE("scopes", '') LIKE '%read_facilities%'
        OR COALESCE("scopes", '') LIKE '%read_medals%'
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_eve_account_tokens_account"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "eve_account_tokens"`);
  }
}
