import { Module } from '@nestjs/common';
import { AdminRoyaltiesController } from './admin-royalties.controller';
import { AuthorAnalyticsController } from './royalty.controller';
import { PayoutsController } from './payouts.controller';
import { RoyaltyService } from './royalty.service';

@Module({
  controllers: [
    AuthorAnalyticsController,
    PayoutsController,
    AdminRoyaltiesController,
  ],
  providers: [RoyaltyService],
  exports: [RoyaltyService],
})
export class RoyaltiesModule {}
