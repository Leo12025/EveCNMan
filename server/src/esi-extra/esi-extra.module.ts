import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiExtraService } from './esi-extra.service';
import { EsiExtraController } from './esi-extra.controller';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { Membership } from '../common/entities/membership.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { Asset } from '../common/entities/asset.entity';
import { Structure } from '../common/entities/structure.entity';
import { EsiModule } from '../esi/esi.module';
import { UniverseModule } from '../universe/universe.module';
import { CorpAccessModule } from '../access/corp-access.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([EsiRecord, EveAccount, EveAccountToken, Membership, WalletJournal, Asset, Structure]),
    EsiModule,
    UniverseModule,
    CorpAccessModule,
  ],
  controllers: [EsiExtraController],
  providers: [EsiExtraService],
  exports: [EsiExtraService],
})
export class EsiExtraModule {}
