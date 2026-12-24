import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { SiteController } from './site.controller';
import { SiteService } from './site.service';

@Module({
  imports: [SettingsModule],
  controllers: [SiteController],
  providers: [SiteService],
})
export class SiteModule {}
