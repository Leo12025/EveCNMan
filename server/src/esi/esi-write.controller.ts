import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { EsiWriteService } from './esi-write.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { EsiWriteGuard } from '../common/guards/esi-write.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RequireWriteFeature } from '../common/decorators/require-write-feature.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { EveAccount } from '../common/entities';
import {
  BookmarkActionDto,
  CalendarActionDto,
  CancelOrderDto,
  CloneActionDto,
  ContactActionDto,
  ContractActionDto,
  FittingActionDto,
  FleetActionDto,
  MailActionDto,
  MoveAssetDto,
  SkillQueueActionDto,
  ToggleFlagDto,
  UiActionDto,
  AuditQueryDto,
} from './dto/esi-write.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('esi/write')
export class EsiWriteController {
  constructor(private readonly writes: EsiWriteService) {}

  private account(req: Request): EveAccount {
    return (req as any).esiAccount as EveAccount;
  }

  // ---- 管理员：功能开关与审计 ----

  /** 列出全部写功能及开关状态（默认关闭） */
  @Get('features')
  features() {
    return this.writes.listFlags();
  }

  /** 超级管理员：开启/关闭指定写功能 */
  @UseGuards(RolesGuard)
  @Roles('super_admin')
  @Put('features/:feature')
  toggle(
    @CurrentUser() user: AuthUser,
    @Param('feature') feature: string,
    @Body() dto: ToggleFlagDto,
  ) {
    return this.writes.toggleFlag(feature, dto.enabled, user);
  }

  /** 超级管理员：查询写操作审计日志 */
  @UseGuards(RolesGuard)
  @Roles('super_admin')
  @Get('audits')
  audits(@Query() query: AuditQueryDto) {
    return this.writes.listAudits(query.characterId, query.limit ?? 50);
  }

  // ---- 写操作（每个接口均受功能开关 + scope 校验） ----

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('mail.send')
  @Post('mail/:id/send')
  sendMail(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: MailActionDto) {
    return this.writes.sendMail(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('mail.organize')
  @Post('mail/:id/organize')
  organizeMail(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: MailActionDto) {
    return this.writes.organizeMail(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('calendar.respond')
  @Post('calendar/:id/respond')
  respondCalendar(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: CalendarActionDto) {
    return this.writes.calendar(user, this.account(req), { ...dto, action: 'respond' });
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('calendar.manage')
  @Post('calendar/:id/manage')
  manageCalendar(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: CalendarActionDto) {
    return this.writes.calendar(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('ui.openWindow')
  @Post('ui/:id/window')
  openWindow(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: UiActionDto) {
    return this.writes.ui(user, this.account(req), { ...dto, action: 'openWindow' });
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('ui.waypoint')
  @Post('ui/:id/waypoint')
  setWaypoint(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: UiActionDto) {
    return this.writes.ui(user, this.account(req), { ...dto, action: 'waypoint' });
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('contacts.write')
  @Post('contacts/:id')
  contacts(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: ContactActionDto) {
    return this.writes.contacts(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('bookmarks.write')
  @Post('bookmarks/:id')
  bookmarks(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: BookmarkActionDto) {
    return this.writes.bookmarks(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('fittings.write')
  @Post('fittings/:id')
  fittings(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: FittingActionDto) {
    return this.writes.fittings(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('orders.cancel')
  @Post('orders/:id/cancel')
  cancelOrder(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: CancelOrderDto) {
    return this.writes.cancelOrder(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('contracts.respond')
  @Post('contracts/:id')
  contracts(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: ContractActionDto) {
    return this.writes.contracts(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('skills.queue')
  @Post('skills/:id')
  skills(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: SkillQueueActionDto) {
    return this.writes.skills(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('clones.manage')
  @Post('clones/:id')
  clones(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: CloneActionDto) {
    return this.writes.clones(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('fleet.manage')
  @Post('fleet/:id')
  fleet(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: FleetActionDto) {
    return this.writes.fleet(user, this.account(req), dto);
  }

  @UseGuards(EsiWriteGuard)
  @RequireWriteFeature('assets.move')
  @Post('assets/:id/move')
  moveAsset(@CurrentUser() user: AuthUser, @Req() req: Request, @Body() dto: MoveAssetDto) {
    return this.writes.moveAsset(user, this.account(req), dto);
  }
}
