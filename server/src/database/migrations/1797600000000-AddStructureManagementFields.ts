import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddStructureManagementFields1797600000000 implements MigrationInterface {
  name = 'AddStructureManagementFields1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "name" varchar`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "fuelExpiresAt" varchar`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "stateTimerStart" varchar`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "stateTimerEnd" varchar`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "reinforceHour" integer`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "nextReinforceHour" integer`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "nextReinforceApply" varchar`);
    await queryRunner.query(`ALTER TABLE "structures" ADD COLUMN "unanchorsAt" varchar`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "unanchorsAt"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "nextReinforceApply"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "nextReinforceHour"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "reinforceHour"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "stateTimerEnd"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "stateTimerStart"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "fuelExpiresAt"`);
    await queryRunner.query(`ALTER TABLE "structures" DROP COLUMN "name"`);
  }
}
