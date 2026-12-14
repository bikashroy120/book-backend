import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { DeliveryChargeService } from './delivery-charge.service';
import { OrderMailListener } from './order-mail.listener';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [StockModule],
  controllers: [OrdersController],
  providers: [OrdersService, DeliveryChargeService, OrderMailListener],
  exports: [OrdersService, DeliveryChargeService],
})
export class OrdersModule {}
