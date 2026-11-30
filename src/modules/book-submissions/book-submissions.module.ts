import { Module } from '@nestjs/common';
import { BooksModule } from '../books/books.module';
import { BookSubmissionsController } from './book-submissions.controller';
import { BookSubmissionsService } from './book-submissions.service';

@Module({
  imports: [BooksModule],
  controllers: [BookSubmissionsController],
  providers: [BookSubmissionsService],
})
export class BookSubmissionsModule {}
