import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { VisitorAlertService } from './visitor-alert.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { SubmitVisitorDto, UpdateVisitorStatusDto } from './dto/visitor-alert.dto';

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
}
