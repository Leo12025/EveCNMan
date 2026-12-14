import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCharacterSkills1797292800001 implements MigrationInterface {
  name = 'AddCharacterSkills1797292800001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "character_skills" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "characterId" integer NOT NULL, "skillId" integer NOT NULL, "name" varchar NOT NULL, "groupId" integer, "categoryId" integer, "trainedLevel" integer NOT NULL DEFAULT (0), "skillpoints" integer NOT NULL DEFAULT (0), "updatedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_character_skills_char_skill" ON "character_skills" ("characterId", "skillId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_character_skills_char" ON "character_skills" ("characterId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_character_skills_skill" ON "character_skills" ("skillId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_character_skills_group" ON "character_skills" ("groupId")`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "character_skill_queues" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "characterId" integer NOT NULL, "skillId" integer NOT NULL, "name" varchar NOT NULL, "queuePosition" integer NOT NULL, "finishDate" datetime, "levelStart" integer NOT NULL DEFAULT (0), "levelEnd" integer NOT NULL DEFAULT (1), "updatedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_character_skill_queues_char" ON "character_skill_queues" ("characterId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "character_skill_queues"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "character_skills"`);
  }
}
