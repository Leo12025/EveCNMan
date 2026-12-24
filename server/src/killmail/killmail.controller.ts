import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { KillmailService } from './killmail.service';

@Controller('killmails')
@UseGuards(JwtAuthGuard)
export class KillmailController {
  constructor(private readonly killmails: KillmailService) {}

  private id(value?: string): number | undefined {
    if (value == null || value === '') return undefined;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.killmails.stats(user);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('characterId') characterId?: string,
    @Query('orgId') orgId?: string,
    @Query('side') side?: string,
    @Query('shipTypeId') shipTypeId?: string,
    @Query('systemId') systemId?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.killmails.list(user, {
      characterId: this.id(characterId),
      orgId: this.id(orgId),
      side: side === 'victim' || side === 'attacker' ? side : undefined,
      shipTypeId: this.id(shipTypeId),
      systemId: this.id(systemId),
      q: q || undefined,
      from: from || undefined,
      to: to || undefined,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 50,
    });
  }

  @Get(':killmailId')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('killmailId') killmailId: string,
    @Query('market') market?: string,
  ) {
    return this.killmails.detail(this.id(killmailId) || 0, user, market);
  }

  @Post('sync/character/:accountId')
  syncCharacter(@CurrentUser() user: AuthUser, @Param('accountId') accountId: string) {
    return this.killmails.syncCharacter(this.id(accountId) || 0, user);
  }

  @Post('sync/corporation/:orgId')
  syncCorporation(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.killmails.syncCorporation(this.id(orgId) || 0, user);
  }
}
