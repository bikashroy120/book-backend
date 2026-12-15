import { Module } from '@nestjs/common';
import { FraudCheckController } from './fraud-check.controller';
import { FraudCheckService } from './fraud-check.service';

@Module({
  controllers: [FraudCheckController],
  providers: [FraudCheckService],
})
export class FraudCheckModule {}
