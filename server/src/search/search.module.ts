import { Module } from '@nestjs/common';
import { MembersModule } from '../members/members.module';
import { OrgsModule } from '../orgs/orgs.module';
import { StructuresModule } from '../structures/structures.module';
import { EsiExtraModule } from '../esi-extra/esi-extra.module';
import { TaxesModule } from '../taxes/taxes.module';
import { WalletsModule } from '../wallets/wallets.module';
import { KillmailModule } from '../killmail/killmail.module';
import { SkillsModule } from '../skills/skills.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [
    MembersModule, OrgsModule, StructuresModule, EsiExtraModule,
    TaxesModule, WalletsModule, KillmailModule, SkillsModule,
  ],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
