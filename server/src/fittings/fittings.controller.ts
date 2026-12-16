import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { FittingsService } from './fittings.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('fittings')
export class FittingsController {
  constructor(private readonly fittings: FittingsService) {}

  /** 同步某角色的配装（账号 ID） */
  @Post('sync/:accountId')
  sync(@Param('accountId') accountId: number, @CurrentUser() user: AuthUser) {
    return this.fittings.syncCharacter(Number(accountId), user);
  }

  /** 列出可见配装 */
  @Get()
  list(@CurrentUser() user: AuthUser, @Query('characterId') characterId?: string) {
    return this.fittings.list(user, characterId ? Number(characterId) : undefined);
  }

  /** 配装详情 */
  @Get(':id')
  detail(@Param('id') id: number, @CurrentUser() user: AuthUser) {
    return this.fittings.detail(Number(id), user);
  }
}
