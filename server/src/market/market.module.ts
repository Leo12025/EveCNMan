import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MarketService } from './market.service';
import { MarketController } from './market.controller';
import { MarketOrder } from './order.entity';
import { PriceWatch } from './price-watch.entity';
import { PriceHistory } from './price-history.entity';
import { MarketPrice } from './market-price.entity';
import { EsiModule } from '../esi/esi.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { UniverseModule } from '../universe/universe.module';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { CharacterSkill } from '../common/entities/skill.entity';
import { Diplomacy } from '../common/entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MarketOrder,
      PriceWatch,
      PriceHistory,
      MarketPrice,
      EveAccount,
      EveAccountToken,
      CharacterSkill,
      Diplomacy,
    ]),
    EsiModule,
    CorpAccessModule,
    UniverseModule,
  ],
  controllers: [MarketController],
  providers: [MarketService],
  exports: [MarketService],
})
export class MarketModule {}
