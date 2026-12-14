import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { SkillsService } from './skills.service';

@UseGuards(JwtAuthGuard)
@Controller('skills')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get('my')
  my(
    @CurrentUser() user: AuthUser,
    @Query('characterId') characterId?: string,
    @Query('q') q?: string,
    @Query('groupId') groupId?: string,
    @Query('categoryId') categoryId?: string,
    @Query('level') level?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.skills.mySkills(user, {
      characterId: characterId ? +characterId : undefined,
      q, groupId: groupId ? +groupId : undefined,
      categoryId: categoryId ? +categoryId : undefined,
      level: level ? +level : undefined,
      page: +page, pageSize: +pageSize,
    });
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser, @Query('characterId') characterId?: string) {
    return this.skills.stats(user, characterId ? +characterId : undefined);
  }

  @Get('queue')
  queue(@CurrentUser() user: AuthUser, @Query('characterId') characterId?: string) {
    return this.skills.queue(user, characterId ? +characterId : undefined);
  }

  @Get('matrix')
  matrix(
    @CurrentUser() user: AuthUser,
    @Query('orgId') orgId?: string,
    @Query('skillIds') skillIds?: string,
    @Query('q') q?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    const ids = (skillIds || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return this.skills.matrix(user, {
      orgId: orgId ? +orgId : undefined,
      skillIds: ids.length ? ids : undefined,
      q, page: +page, pageSize: +pageSize,
    });
  }

  @Get('groups')
  groups() {
    return this.skills.listSkillGroups();
  }

  @Get('catalog')
  catalog(
    @Query('q') q?: string,
    @Query('groupId') groupId?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.skills.catalog({ q, groupId: groupId ? +groupId : undefined, page: +page, pageSize: +pageSize });
  }
}
