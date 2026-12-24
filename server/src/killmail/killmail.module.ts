import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { EsiModule } from '../esi/esi.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { EveAccount, MarketPrice, Organization, UniverseSystem, UniverseType } from '../common/entities';
import { Killmail, KillmailCelestial, KillmailParticipant } from '../common/entities/killmail.entity';
import { KillmailController } from './killmail.controller';
import { KillmailImageController } from './killmail-image.controller';
import { KillmailService } from './killmail.service';
import { KillmailMarketService } from './killmail-market.service';
import { KillmailCelestialService } from './killmail-celestial.service';

@Module({
  imports: [
    AuthModule,
    EsiModule,
    CorpAccessModule,
    TypeOrmModule.forFeature([
      Killmail,
      KillmailParticipant,
      EveAccount,
      Organization,
      UniverseType,
      UniverseSystem,
      MarketPrice,
      KillmailCelestial,
    ]),
  ],
  controllers: [KillmailController, KillmailImageController],
  providers: [KillmailService, KillmailMarketService, KillmailCelestialService],
  exports: [KillmailService, KillmailMarketService, KillmailCelestialService],
})
export class KillmailModule {}
