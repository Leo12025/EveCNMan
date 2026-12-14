import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUniverseItemTypes1797292800000 implements MigrationInterface {
  name = 'AddUniverseItemTypes1797292800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "universe_categories" ("categoryId" integer PRIMARY KEY NOT NULL, "name" varchar(255) NOT NULL, "published" boolean NOT NULL DEFAULT (1), "syncedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "universe_groups" ("groupId" integer PRIMARY KEY NOT NULL, "name" varchar(255) NOT NULL, "categoryId" integer, "published" boolean NOT NULL DEFAULT (1), "syncedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_universe_groups_category" ON "universe_groups" ("categoryId")`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "universe_types" ("typeId" integer PRIMARY KEY NOT NULL, "name" varchar(255) NOT NULL, "groupId" integer, "description" text, "volume" real, "mass" real, "radius" real, "published" boolean NOT NULL DEFAULT (1), "marketGroupId" integer, "syncedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_universe_types_name" ON "universe_types" ("name")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_universe_types_group" ON "universe_types" ("groupId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "universe_types"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "universe_groups"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "universe_categories"`);
  }
}
