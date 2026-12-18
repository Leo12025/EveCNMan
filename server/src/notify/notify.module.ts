import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotifyService } from './notify.service';
import { NotifyController } from './notify.controller';
import { Notification } from './notification.entity';
import { NotifyConfig } from './notify-config.entity';
import { PushQueueItem } from './push-queue.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Notification, NotifyConfig, PushQueueItem])],
  controllers: [NotifyController],
  providers: [NotifyService],
  exports: [NotifyService],
})
export class NotifyModule {}
