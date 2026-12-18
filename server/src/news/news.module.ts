import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { NotifyModule } from '../notify/notify.module';
import { CommonModule } from '../common/common.module';
import { NewsService } from './news.service';
import { NewsController } from './news.controller';

@Module({
  imports: [TypeOrmModule.forFeature([EsiRecord]), NotifyModule, CommonModule],
  controllers: [NewsController],
  providers: [NewsService],
  exports: [NewsService],
})
export class NewsModule {}
