import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiService } from './esi.service';
import { EsiTokenService } from './esi-token.service';
import { EsiSyncService } from './esi.sync.service';
import { EsiSchedulerService } from './esi.scheduler';
import { EsiController } from './esi.controller';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { Organization } from '../common/entities/organization.entity';
import { Membership } from '../common/entities/membership.entity';
import { Asset } from '../common/entities/asset.entity';
import { TaxRecord } from '../common/entities/tax-record.entity';
import { SyncLog } from '../common/entities/sync-log.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { WalletBalance } from '../common/entities/wallet-balance.entity';
import { CharacterSnapshot } from '../common/entities/character-snapshot.entity';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { CharacterSkill, CharacterSkillQueue, UniverseType, UniverseGroup } from '../common/entities';
import { StructuresModule } from '../structures/structures.module';
import { NotifyModule } from '../notify/notify.module';

@Global()
@Module({
  imports: [
    StructuresModule,
    NotifyModule,
    TypeOrmModule.forFeature([
      EveAccount,
      EveAccountToken,
      Organization,
      Membership,
      Asset,
      TaxRecord,
      SyncLog,
      WalletJournal,
      WalletBalance,
      CharacterSnapshot,
      EsiRecord,
      CharacterSkill,
      CharacterSkillQueue,
      UniverseType,
      UniverseGroup,
    ]),
  ],
  controllers: [EsiController],
  providers: [EsiService, EsiTokenService, EsiSyncService, EsiSchedulerService],
  exports: [EsiService, EsiTokenService, EsiSyncService],
})
export class EsiModule {}
