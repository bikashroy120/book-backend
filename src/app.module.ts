import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AuthGuard } from './common/guards/auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { validate } from './core/config/env.validation';
import { PrismaModule } from './core/database/prisma.module';
import { MailModule } from './core/mail/mail.module';
import { UploadModule } from './core/storage/upload.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { AuthorsModule } from './modules/authors/authors.module';
import { PublishersModule } from './modules/publishers/publishers.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { BooksModule } from './modules/books/books.module';
import { StockModule } from './modules/stock/stock.module';
import { ShopsModule } from './modules/shops/shops.module';
import { OrdersModule } from './modules/orders/orders.module';
import { CounterOrdersModule } from './modules/counter-orders/counter-orders.module';
import { OrderManagementModule } from './modules/order-management/order-management.module';
import { CourierIntegrationsModule } from './modules/courier-integrations/courier-integrations.module';
import { FraudCheckModule } from './modules/fraud-check/fraud-check.module';
import { CartModule } from './modules/cart/cart.module';
import { WishlistModule } from './modules/wishlist/wishlist.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { ManuscriptsModule } from './modules/manuscripts/manuscripts.module';
import { RoyaltiesModule } from './modules/royalties/royalties.module';
import { CostsModule } from './modules/costs/costs.module';
import { MessagesModule } from './modules/messages/messages.module';
import { ChatModule } from './modules/chat/chat.module';
import { MagazinesModule } from './modules/magazines/magazines.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { FollowUpsModule } from './modules/follow-ups/follow-ups.module';
import { BookSubmissionsModule } from './modules/book-submissions/book-submissions.module';
import { BookBundlesModule } from './modules/book-bundles/book-bundles.module';
import { SiteModule } from './modules/site/site.module';

const scheduleModule = process.env.VERCEL ? [] : [ScheduleModule.forRoot()];

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validate,
    }),
    JwtModule.register({ global: true }),
    EventEmitterModule.forRoot(),
    ...scheduleModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    PrismaModule,
    MailModule,
    UploadModule,
    AuthModule,
    UsersModule,
    AddressesModule,
    AuthorsModule,
    PublishersModule,
    CategoriesModule,
    BooksModule,
    StockModule,
    ShopsModule,
    OrdersModule,
    CounterOrdersModule,
    OrderManagementModule,

    CourierIntegrationsModule,
    FraudCheckModule,
    CartModule,
    WishlistModule,
    ReviewsModule,
    ManuscriptsModule,
    RoyaltiesModule,
    CostsModule,
    MessagesModule,
    ChatModule,
    MagazinesModule,
    DashboardModule,
    ReportsModule,
    SettingsModule,
    EmployeesModule,
    FollowUpsModule,
    BookSubmissionsModule,
    BookBundlesModule,
    SiteModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
