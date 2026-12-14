import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { StructuresService } from './structures.service';
import { UpdateNoteDto } from './dto/update-note.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('viewer')
@Controller('structures')
export class StructuresController {
  constructor(private readonly service: StructuresService) {}

  @Get()
  list(
    @Query('corporationId') corporationId?: string,
    @Query('allianceId') allianceId?: string,
    @Query('systemId') systemId?: string,
    @Query('typeId') typeId?: string,
    @Query('state') state?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.list({
      corporationId: corporationId ? Number(corporationId) : undefined,
      allianceId: allianceId ? Number(allianceId) : undefined,
      systemId: systemId ? Number(systemId) : undefined,
      typeId: typeId ? Number(typeId) : undefined,
      state,
      search,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 50,
    });
  }

  @Get('stats')
  stats(@Query('corporationId') corporationId?: string, @Query('allianceId') allianceId?: string) {
    return this.service.stats(
      corporationId ? Number(corporationId) : undefined,
      allianceId ? Number(allianceId) : undefined,
    );
  }

  @Post(':id/note')
  @Roles('officer', 'admin')
  updateNote(@Param('id') id: string, @Body() body: UpdateNoteDto) {
    return this.service.updateNote(id, body.note ?? '');
  }
}
