import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiModule } from '../esi/esi.module';
import { AuthModule } from '../auth/auth.module';
import { CorpAccessModule } from '../access/corp-access.module';
import { EveAccount, Fitting, UniverseType } from '../common/entities';
import { FittingsService } from './fittings.service';
import { FittingsController } from './fittings.controller';

@Module({
  imports: [EsiModule, AuthModule, CorpAccessModule, TypeOrmModule.forFeature([Fitting, EveAccount, UniverseType])],
  controllers: [FittingsController],
  providers: [FittingsService],
  exports: [FittingsService],
})
export class FittingsModule {}
