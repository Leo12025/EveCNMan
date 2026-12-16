import { MigrationInterface, QueryRunner } from 'typeorm';

/** 合同模块：合同头 / 物品 / 出价三张表 */
export class AddContracts1797900000001 implements MigrationInterface {
  name = 'AddContracts1797900000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "contracts" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "ownerType" varchar NOT NULL,
        "ownerId" integer NOT NULL,
        "externalContractId" integer NOT NULL,
        "type" varchar,
        "status" varchar,
        "title" varchar,
        "issuerId" integer,
        "issuerName" varchar,
        "assigneeId" integer,
        "assigneeName" varchar,
        "acceptorId" integer,
        "acceptorName" varchar,
        "price" double NOT NULL DEFAULT (0),
        "reward" double NOT NULL DEFAULT (0),
        "collateral" double NOT NULL DEFAULT (0),
        "issuedAt" datetime,
        "expiresAt" datetime,
        "acceptedAt" datetime,
        "completedAt" datetime,
        "raw" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "UQ_contracts_owner_external" UNIQUE ("ownerType", "ownerId", "externalContractId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contracts_status" ON "contracts" ("status")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contracts_type" ON "contracts" ("type")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contracts_issued" ON "contracts" ("issuedAt")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contracts_owner" ON "contracts" ("ownerType", "ownerId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "contract_items" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "contractId" integer NOT NULL,
        "recordId" integer NOT NULL,
        "typeId" integer NOT NULL,
        "itemId" integer,
        "quantity" integer NOT NULL DEFAULT (0),
        "isIncluded" boolean NOT NULL DEFAULT (1),
        "raw" text,
        CONSTRAINT "UQ_contract_items_contract_record" UNIQUE ("contractId", "recordId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contract_items_contract" ON "contract_items" ("contractId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "contract_bids" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "contractId" integer NOT NULL,
        "bidId" integer NOT NULL,
        "bidderId" integer,
        "bidderName" varchar,
        "price" double NOT NULL DEFAULT (0),
        "date" datetime,
        "raw" text,
        CONSTRAINT "UQ_contract_bids_bid" UNIQUE ("bidId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_contract_bids_contract" ON "contract_bids" ("contractId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contract_bids_contract"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contract_bids"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contract_items_contract"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contract_items"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contracts_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contracts_issued"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contracts_type"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contracts_status"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contracts"`);
  }
}
