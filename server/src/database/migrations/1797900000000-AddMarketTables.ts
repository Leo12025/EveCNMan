import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 市场模块生产建表：
 * - market_prices：ESI /markets/prices/ 全市场参考价（typeId 主键，按 typeId upsert）
 * - price_history：物品每日行情历史（区域×物品×日期 去重）
 * - price_watches 补齐 watchPrice / alertMessage / lastAlertAt 告警列
 */
export class AddMarketTables1797900000000 implements MigrationInterface {
  name = 'AddMarketTables1797900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "market_prices" (
        "typeId" integer PRIMARY KEY NOT NULL,
        "averagePrice" real NOT NULL DEFAULT (0),
        "adjustedPrice" real NOT NULL DEFAULT (0),
        "syncedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "price_history" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "regionId" integer NOT NULL,
        "typeId" integer NOT NULL,
        "typeName" varchar,
        "date" varchar NOT NULL,
        "avgPrice" real NOT NULL DEFAULT (0),
        "highest" real NOT NULL DEFAULT (0),
        "lowest" real NOT NULL DEFAULT (0),
        "volume" real NOT NULL DEFAULT (0),
        "generatedAt" bigint NOT NULL DEFAULT (0)
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_price_history_region_type_date" ON "price_history" ("regionId", "typeId", "date")`,
    );

    // 兼容由 synchronize 建表的旧库：列已存在则跳过，避免重复 ADD COLUMN 报错
    if (!(await queryRunner.hasColumn('price_watches', 'watchPrice'))) {
      await queryRunner.query(`ALTER TABLE "price_watches" ADD COLUMN "watchPrice" real`);
    }
    if (!(await queryRunner.hasColumn('price_watches', 'alertMessage'))) {
      await queryRunner.query(`ALTER TABLE "price_watches" ADD COLUMN "alertMessage" varchar`);
    }
    if (!(await queryRunner.hasColumn('price_watches', 'lastAlertAt'))) {
      await queryRunner.query(`ALTER TABLE "price_watches" ADD COLUMN "lastAlertAt" datetime`);
    }

    // ESI 订单导入按 esiOrderId 去重，索引可显著加速批量 upsert
    if (await queryRunner.hasTable('market_orders')) {
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_market_orders_esi_order" ON "market_orders" ("esiOrderId")`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_market_orders_esi_order"`);

    if (await queryRunner.hasColumn('price_watches', 'lastAlertAt')) {
      await queryRunner.query(`ALTER TABLE "price_watches" DROP COLUMN "lastAlertAt"`);
    }
    if (await queryRunner.hasColumn('price_watches', 'alertMessage')) {
      await queryRunner.query(`ALTER TABLE "price_watches" DROP COLUMN "alertMessage"`);
    }
    if (await queryRunner.hasColumn('price_watches', 'watchPrice')) {
      await queryRunner.query(`ALTER TABLE "price_watches" DROP COLUMN "watchPrice"`);
    }

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_price_history_region_type_date"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "price_history"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "market_prices"`);
  }
}
