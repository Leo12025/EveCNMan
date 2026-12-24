import { MigrationInterface, QueryRunner } from 'typeorm';

/** 扩展 killmail 详情字段，并建立星系天体坐标缓存表（用于距离反推） */
export class ExpandKillmailDetail1798500000000 implements MigrationInterface {
  name = 'ExpandKillmailDetail1798500000000';

  private async addColumnIfMissing(
    queryRunner: QueryRunner,
    table: string,
    column: string,
    definition: string,
  ): Promise<void> {
    const rows = await queryRunner.query(`PRAGMA table_info("${table}")`);
    if (!rows.some((r: any) => r.name === column)) {
      await queryRunner.query(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`);
    }
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.addColumnIfMissing(queryRunner, 'killmails', 'victimDamageTaken', 'real');
    await this.addColumnIfMissing(queryRunner, 'killmails', 'securityStatus', 'real');
    await this.addColumnIfMissing(queryRunner, 'killmails', 'victimPositionJson', 'text');
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "killmail_celestials" ("entityId" integer PRIMARY KEY NOT NULL, "systemId" integer NOT NULL, "name" varchar, "category" varchar(16) NOT NULL, "x" real NOT NULL, "y" real NOT NULL, "z" real NOT NULL, "syncedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_killmail_celestials_system" ON "killmail_celestials" ("systemId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "killmail_celestials"`);
  }
}
