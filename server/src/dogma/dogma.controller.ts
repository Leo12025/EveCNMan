import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { DogmaService, FittingItemInput } from './dogma.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('dogma')
export class DogmaController {
  constructor(private readonly dogma: DogmaService) {}

  /** 管理员：同步属性/effect 定义（数量少，可重复） */
  @Roles('super_admin')
  @Post('sync-definitions')
  async syncDefinitions() {
    try {
      return await this.dogma.syncDefinitions();
    } catch (e: any) {
      throw new Error(`同步 dogma 定义失败: ${e?.message || e}`);
    }
  }

  /** 管理员：同步配装相关类型的属性值（force=全量重拉） */
  @Roles('super_admin')
  @Post('sync-types')
  syncTypes(@Query('force') force = 'false') {
    return this.dogma.syncTypeAttributes(force === 'true');
  }

  /** 查询某类型的 dogma 属性列表 */
  @Get('types/:id')
  typeDogma(@Param('id') id: number) {
    return this.dogma.getTypeDogma(Number(id));
  }

  /** 配装模拟计算：舰船 + 装备列表 + 技能等级 */
  @Post('calculate')
  calculate(@Body() body: { shipTypeId: number; items: FittingItemInput[]; skills?: Record<number, number> }) {
    return this.dogma.calculate(Number(body.shipTypeId), body.items || [], body.skills || {});
  }
}
