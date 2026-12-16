import { Module } from '@nestjs/common';
import {
  BookBundlesController,
  StoreBookBundlesController,
} from './book-bundles.controller';
import { BookBundlesService } from './book-bundles.service';

@Module({
  controllers: [BookBundlesController, StoreBookBundlesController],
  providers: [BookBundlesService],
  exports: [BookBundlesService],
})
export class BookBundlesModule {}
