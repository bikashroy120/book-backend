import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BookStatus,
  BookSubmissionStatus,
  CoverType,
  Prisma,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BooksService } from '../books/books.service';
import type { AuthUser } from '../../common/types/auth-user';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import { PrismaService } from '../../core/database/prisma.service';
import { CreateBookDTO } from '../books/dto/create-book.dto';
import type { CreateBookSubmissionDTO } from './dto/create-book-submission.dto';
import type { BookSubmissionQueryDTO } from './dto/book-submission-query.dto';
import type { ReviewBookSubmissionDTO } from './dto/review-book-submission.dto';

@Injectable()
export class BookSubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly books: BooksService,
  ) {}

  async create(user: AuthUser, input: CreateBookSubmissionDTO) {
    const author = await this.prisma.authorProfile.findUnique({
      where: { userId: user.id },
      select: { id: true, user: { select: { name: true } } },
    });
    if (!author) throw new NotFoundException('Author profile not found');
    return this.prisma.bookSubmission.create({
      data: {
        authorId: author.id,
        title: input.title,
        submittedData: this.toJson(input, author.user.name),
      },
    });
  }

  async findMine(user: AuthUser, pageInput?: number, limitInput?: number) {
    const { page, limit, skip, take } = pageSkip(pageInput, limitInput);
    const author = await this.prisma.authorProfile.findUnique({
      where: { userId: user.id },
      select: { id: true, user: { select: { name: true } } },
    });
    if (!author) throw new NotFoundException('Author profile not found');
    const where = { authorId: author.id };
    const [data, total] = await Promise.all([
      this.prisma.bookSubmission.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.bookSubmission.count({ where }),
    ]);
    return { data, meta: pageMeta(page, limit, total) };
  }

  async findAll(query: BookSubmissionQueryDTO) {
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    const where: Prisma.BookSubmissionWhereInput = query.status
      ? { status: query.status }
      : {};
    const [data, total] = await Promise.all([
      this.prisma.bookSubmission.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'asc' },
        include: {
          author: {
            select: {
              id: true,
              user: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
      this.prisma.bookSubmission.count({ where }),
    ]);
    return { data, meta: pageMeta(page, limit, total) };
  }

  async updateRevision(
    user: AuthUser,
    id: string,
    input: CreateBookSubmissionDTO,
  ) {
    const author = await this.prisma.authorProfile.findUnique({
      where: { userId: user.id },
      select: { id: true, user: { select: { name: true } } },
    });
    const submission = await this.prisma.bookSubmission.findFirst({
      where: {
        id,
        authorId: author?.id ?? '',
        status: BookSubmissionStatus.REVISION_REQUESTED,
      },
    });
    if (!submission) {
      throw new NotFoundException('Revision-requested submission not found');
    }
    const updated = await this.prisma.bookSubmission.updateMany({
      where: {
        id,
        authorId: submission.authorId,
        status: BookSubmissionStatus.REVISION_REQUESTED,
      },
      data: {
        title: input.title,
        submittedData: this.toJson(input, author?.user.name ?? ''),
        status: BookSubmissionStatus.PENDING,
        reviewNote: null,
        reviewedAt: null,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'Submission status changed; reload and retry',
      );
    }
    return this.prisma.bookSubmission.findUniqueOrThrow({ where: { id } });
  }

  async review(reviewer: AuthUser, id: string, input: ReviewBookSubmissionDTO) {
    const submission = await this.prisma.bookSubmission.findUnique({
      where: { id },
    });
    if (!submission) throw new NotFoundException('Book submission not found');
    if (submission.status !== BookSubmissionStatus.PENDING) {
      throw new ConflictException('Only pending submissions can be reviewed');
    }

    if (input.status === BookSubmissionStatus.APPROVED) {
      const author = await this.prisma.authorProfile.findUniqueOrThrow({
        where: { id: submission.authorId },
        select: { user: { select: { name: true } } },
      });
      const bookInput = await this.toBookInput(
        submission.submittedData,
        submission.authorId,
        author.user.name,
      );
      const claimed = await this.prisma.bookSubmission.updateMany({
        where: { id, status: BookSubmissionStatus.PENDING },
        data: {
          status: BookSubmissionStatus.APPROVED,
          reviewerId: reviewer.id,
          reviewNote: input.reviewNote ?? null,
          reviewedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'Submission status changed; reload and retry',
        );
      }
      let book: Awaited<ReturnType<BooksService['create']>>;
      try {
        book = await this.books.create(reviewer, bookInput);
      } catch (error) {
        await this.prisma.bookSubmission.updateMany({
          where: { id, status: BookSubmissionStatus.APPROVED },
          data: {
            status: BookSubmissionStatus.PENDING,
            reviewerId: null,
            reviewNote: null,
            reviewedAt: null,
          },
        });
        throw error;
      }
      const reviewedSubmission =
        await this.prisma.bookSubmission.findUniqueOrThrow({ where: { id } });
      return { submission: reviewedSubmission, book };
    }

    const updated = await this.prisma.bookSubmission.updateMany({
      where: { id, status: BookSubmissionStatus.PENDING },
      data: {
        status: input.status,
        reviewerId: reviewer.id,
        reviewNote: input.reviewNote ?? null,
        reviewedAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'Submission status changed; reload and retry',
      );
    }
    return this.prisma.bookSubmission.findUniqueOrThrow({ where: { id } });
  }

  private toJson(
    input: CreateBookSubmissionDTO,
    authorName: string,
  ): Prisma.InputJsonObject {
    return {
      title: input.title,
      categoryId: input.categoryId,
      publisherId: input.publisherId,
      authorName,
      ...(input.translatorName ? { translatorName: input.translatorName } : {}),
      coverType: input.coverType,
      price: input.price,
      discountPercent: input.discountPercent,
      ...(input.totalPages !== undefined
        ? { totalPages: input.totalPages }
        : {}),
      ...(input.publishYear !== undefined
        ? { publishYear: input.publishYear }
        : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.coverImageUrl !== undefined
        ? { coverImageUrl: input.coverImageUrl }
        : {}),
      ...(input.imageUrls !== undefined ? { imageUrls: input.imageUrls } : {}),
      ...(input.samplePdfUrl !== undefined
        ? { samplePdfUrl: input.samplePdfUrl }
        : {}),
    };
  }

  private async toBookInput(
    value: Prisma.JsonValue,
    authorId: string,
    authorName: string,
  ): Promise<CreateBookDTO> {
    if (value === null || Array.isArray(value) || typeof value !== 'object') {
      throw new ConflictException('Stored submission data is invalid');
    }
    const data = value;
    const title = typeof data.title === 'string' ? data.title : undefined;
    const categoryId =
      typeof data.categoryId === 'string' ? data.categoryId : undefined;
    const publisherId =
      typeof data.publisherId === 'string' ? data.publisherId : undefined;
    const coverType = Object.values(CoverType).find(
      (type) => type === data.coverType,
    );
    if (!title || !categoryId || !publisherId || !coverType) {
      throw new ConflictException('Stored submission data is invalid');
    }
    const imageUrls =
      Array.isArray(data.imageUrls) &&
      data.imageUrls.every((item) => typeof item === 'string')
        ? data.imageUrls.filter(
            (item): item is string => typeof item === 'string',
          )
        : undefined;
    const bookInput = plainToInstance(CreateBookDTO, {
      title,
      categoryId,
      publisherId,
      authorName,
      authorId,
      coverType,
      price: Number(data.price),
      discountPercent: Number(data.discountPercent),
      stock: 0,
      status: BookStatus.DRAFT,
      ...(typeof data.totalPages === 'number'
        ? { totalPages: data.totalPages }
        : {}),
      ...(typeof data.publishYear === 'number'
        ? { publishYear: data.publishYear }
        : {}),
      ...(typeof data.translatorName === 'string'
        ? { translatorName: data.translatorName }
        : {}),
      ...(typeof data.description === 'string'
        ? { description: data.description }
        : {}),
      ...(typeof data.coverImageUrl === 'string'
        ? { coverImageUrl: data.coverImageUrl }
        : {}),
      ...(imageUrls ? { imageUrls } : {}),
      ...(typeof data.samplePdfUrl === 'string'
        ? { samplePdfUrl: data.samplePdfUrl }
        : {}),
    });
    // The publisher assigns the ISBN: the draft gets it when staff edit the
    // book, and it cannot be published without one (BooksService.setStatus).
    const errors = (await validate(bookInput)).filter(
      (error) => error.property !== 'isbn',
    );
    if (errors.length > 0) {
      throw new ConflictException('Stored submission data is invalid');
    }
    return bookInput;
  }
}
