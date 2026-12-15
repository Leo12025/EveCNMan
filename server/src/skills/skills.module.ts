import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';
import { CharacterSkill, CharacterSkillQueue } from '../common/entities/skill.entity';
import { EveAccount, Membership, UniverseGroup, UniverseCategory, UniverseType } from '../common/entities';
import { AuthModule } from '../auth/auth.module';
import { EsiModule } from '../esi/esi.module';
import { UniverseModule } from '../universe/universe.module';
import { CorpAccessModule } from '../access/corp-access.module';

@Module({
  imports: [
    AuthModule,
    EsiModule,
    UniverseModule,
    CorpAccessModule,
    TypeOrmModule.forFeature([CharacterSkill, CharacterSkillQueue, EveAccount, Membership, UniverseGroup, UniverseCategory, UniverseType]),
  ],
  controllers: [SkillsController],
  providers: [SkillsService],
  exports: [SkillsService],
})
export class SkillsModule {}
