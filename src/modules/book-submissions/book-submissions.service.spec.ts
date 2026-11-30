import { BookSubmissionStatus, UserRole } from '@prisma/client';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../core/database/prisma.service';
import { BooksService } from '../books/books.service';
import { BookSubmissionsService } from './book-submissions.service';

describe('BookSubmissionsService', () => {
  it('creates only a draft with no opening stock when a moderator approves', async () => {
    const pending = {
      id: 'submission-1',
      authorId: 'author-profile-1',
      title: 'Submitted title',
      submittedData: {
        title: 'Submitted title',
        categoryId: 'category-1',
        publisherId: 'publisher-1',
        authorName: 'Untrusted submitted name',
        coverType: 'PAPERBACK',
        price: 250,
        discountPercent: 0,
      },
      status: BookSubmissionStatus.PENDING,
    };
    const findUniqueOrThrow = jest
      .fn()
      .mockResolvedValue({ ...pending, status: BookSubmissionStatus.APPROVED });
    const prisma = {
      bookSubmission: {
        findUnique: jest.fn().mockResolvedValue(pending),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow,
      },
      authorProfile: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ user: { name: 'Verified author' } }),
      },
    } as unknown as PrismaService;
    const createBook = jest.fn().mockResolvedValue({ id: 'book-1' });
    const books = { create: createBook } as unknown as BooksService;
    const service = new BookSubmissionsService(prisma, books);
    const moderator: AuthUser = {
      id: 'moderator-1',
      email: 'moderator@example.test',
      role: UserRole.MODERATOR,
    };

    await expect(
      service.review(moderator, 'submission-1', {
        status: BookSubmissionStatus.APPROVED,
      }),
    ).resolves.toMatchObject({ book: { id: 'book-1' } });

    expect(createBook).toHaveBeenCalledWith(
      moderator,
      expect.objectContaining({
        authorId: 'author-profile-1',
        authorName: 'Verified author',
        status: 'DRAFT',
        stock: 0,
      }),
    );
  });
});
