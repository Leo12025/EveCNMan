import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddKillmails1797292800002 implements MigrationInterface {
  name = 'AddKillmails1797292800002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "killmails" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "killmailId" bigint NOT NULL, "hash" varchar(64) NOT NULL, "killTime" datetime NOT NULL, "solarSystemId" integer NOT NULL, "solarSystemName" varchar, "victimCharacterId" integer, "victimCharacterName" varchar, "victimCorporationId" integer, "victimCorporationName" varchar, "victimAllianceId" integer, "victimAllianceName" varchar, "victimShipTypeId" integer, "victimShipName" varchar, "victimValue" real NOT NULL DEFAULT (0), "finalAttackerCharacterId" integer, "finalAttackerCharacterName" varchar, "finalAttackerCorporationId" integer, "finalAttackerCorporationName" varchar, "finalAttackerShipTypeId" integer, "finalAttackerShipName" varchar, "attackerCount" integer NOT NULL DEFAULT (0), "participantsJson" text, "itemsJson" text, "createdAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_killmails_killmailId" ON "killmails" ("killmailId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_killmails_time" ON "killmails" ("killTime")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_killmails_victim_char" ON "killmails" ("victimCharacterId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_killmails_victim_ship" ON "killmails" ("victimShipTypeId")`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "killmail_participants" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "killmailId" bigint NOT NULL, "characterId" integer NOT NULL, "characterName" varchar, "corporationId" integer, "corporationName" varchar, "allianceId" integer, "shipTypeId" integer, "side" varchar(16) NOT NULL, "finalAttacker" boolean NOT NULL DEFAULT (0), "damageDone" real NOT NULL DEFAULT (0), "createdAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_kp_killmail_char_side" ON "killmail_participants" ("killmailId", "characterId", "side")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_kp_char" ON "killmail_participants" ("characterId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_kp_corp" ON "killmail_participants" ("corporationId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "killmail_participants"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "killmails"`);
  }
}
