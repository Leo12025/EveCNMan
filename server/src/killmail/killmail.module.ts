import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { EsiModule } from '../esi/esi.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { EveAccount, Organization, UniverseSystem, UniverseType } from '../common/entities';
import { Killmail, KillmailParticipant } from '../common/entities/killmail.entity';
import { KillmailController } from './killmail.controller';
import { KillmailService } from './killmail.service';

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
    ]),
  ],
  controllers: [KillmailController],
  providers: [KillmailService],
  exports: [KillmailService],
})
export class KillmailModule {}
