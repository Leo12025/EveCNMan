import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IndustryService } from './industry.service';
import { IndustryController } from './industry.controller';
import { IndustryJob } from './job.entity';
import { MiningLedger } from './mining-ledger.entity';
import { MarketPrice } from '../market/market-price.entity';
import { CorpAccessModule } from '../access/corp-access.module';

@Module({
  imports: [TypeOrmModule.forFeature([IndustryJob, MiningLedger, MarketPrice]), CorpAccessModule],
  controllers: [IndustryController],
  providers: [IndustryService],
})
export class IndustryModule {}
