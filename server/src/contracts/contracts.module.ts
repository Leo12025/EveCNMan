import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Contract } from './contract.entity';
import { ContractItem } from './contract-item.entity';
import { ContractBid } from './contract-bid.entity';
import { ContractsService } from './contracts.service';
import { ContractsController } from './contracts.controller';
import { EsiModule } from '../esi/esi.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { UniverseModule } from '../universe/universe.module';
import { EveAccount } from '../common/entities/eve-account.entity';
import { Organization } from '../common/entities/organization.entity';

/**
 * 设为全局模块：EsiSyncService（位于全局 EsiModule）以 @Optional() 注入 ContractsService，
 * 无需修改 esi.module.ts 即可在常规角色/军团同步的扩展领域触发合同同步。
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([Contract, ContractItem, ContractBid, EveAccount, Organization]),
    EsiModule,
    CorpAccessModule,
    UniverseModule,
  ],
  controllers: [ContractsController],
  providers: [ContractsService],
  exports: [ContractsService],
})
export class ContractsModule {}
