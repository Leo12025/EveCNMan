import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { VisitorAlertService } from './visitor-alert.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { SubmitVisitorDto, UpdateVisitorStatusDto } from './dto/visitor-alert.dto';
import { CreateVisitorRuleDto, UpdateVisitorRuleDto } from './dto/visitor-rule.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('visitor-alerts')
export class VisitorAlertController {
  constructor(private readonly service: VisitorAlertService) {}

  @Post('submit')
  submit(@CurrentUser() user: AuthUser, @Body() dto: SubmitVisitorDto) {
    return this.service.submit(user, dto);
  }

  @Get()
  list(@Query('limit') limit?: number) {
    return this.service.list(limit ? Number(limit) : 50);
  }

  @Put(':id/status')
  updateStatus(@Param('id') id: number, @Body() dto: UpdateVisitorStatusDto) {
    return this.service.updateStatus(Number(id), dto);
  }

  // ---- 许可规则管理（管理员） ----

  @Get('rules')
  listRules() {
    return this.service.listRules();
  }

  @UseGuards(RolesGuard)
  @Roles('admin')
  @Post('rules')
  createRule(@Body() dto: CreateVisitorRuleDto) {
    return this.service.createRule(dto);
  }

  @UseGuards(RolesGuard)
  @Roles('admin')
  @Put('rules/:id')
  updateRule(@Param('id') id: number, @Body() dto: UpdateVisitorRuleDto) {
    return this.service.updateRule(Number(id), dto);
  }

  @UseGuards(RolesGuard)
  @Roles('admin')
  @Delete('rules/:id')
  deleteRule(@Param('id') id: number) {
    return this.service.deleteRule(Number(id));
  }
}
