import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiModule } from '../esi/esi.module';
import {
  UniverseType, UniverseGroup, UniverseCategory, UniverseDogmaAttribute,
  UniverseTypeAttribute, UniverseDogmaEffect, UniverseEffectModifier, UniverseTypeEffect,
} from '../common/entities';
import { DogmaService } from './dogma.service';
import { DogmaController } from './dogma.controller';

@Module({
  imports: [EsiModule, TypeOrmModule.forFeature([
    UniverseType, UniverseGroup, UniverseCategory, UniverseDogmaAttribute,
    UniverseTypeAttribute, UniverseDogmaEffect, UniverseEffectModifier, UniverseTypeEffect,
  ])],
  controllers: [DogmaController],
  providers: [DogmaService],
  exports: [DogmaService],
})
export class DogmaModule {}
