import { Module } from '@nestjs/common';
import { OrderManagementModule } from '../order-management/order-management.module';
import { CourierIntegrationsController } from './courier-integrations.controller';
import { CourierIntegrationsService } from './courier-integrations.service';
import { CourierWebhooksController } from './courier-webhooks.controller';
import { ShipmentsService } from './shipments.service';

@Module({
  imports: [OrderManagementModule],
  controllers: [CourierIntegrationsController, CourierWebhooksController],
  providers: [CourierIntegrationsService, ShipmentsService],
})
export class CourierIntegrationsModule {}
