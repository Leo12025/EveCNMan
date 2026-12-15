import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';
import { WalletBalance } from '../common/entities/wallet-balance.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { Organization } from '../common/entities/organization.entity';
import { CorpAccessModule } from '../access/corp-access.module';

@Module({
  imports: [TypeOrmModule.forFeature([WalletBalance, WalletJournal, Organization]), CorpAccessModule],
  controllers: [WalletsController],
  providers: [WalletsService],
  exports: [WalletsService],
})
export class WalletsModule {}
