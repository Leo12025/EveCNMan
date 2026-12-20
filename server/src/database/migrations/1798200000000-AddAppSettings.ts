import { MigrationInterface, QueryRunner } from 'typeorm';

/** 后台可配置项：登录方式开关等 key/value 设置 */
export class AddAppSettings1798200000000 implements MigrationInterface {
  name = 'AddAppSettings1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "app_settings" (
        "key" varchar(80) PRIMARY KEY NOT NULL,
        "value" varchar(200) NOT NULL,
        "updatedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "app_settings"`);
  }
}
