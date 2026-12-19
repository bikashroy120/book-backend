import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookStatus, BundleDiscountType, Prisma } from '@prisma/client';
import { randomToken } from '../../common/utils/crypto';
import { slugify } from '../../common/utils/slug';
import { PrismaService } from '../../core/database/prisma.service';
import { CreateBookBundleDTO } from './dto/create-book-bundle.dto';
import { UpdateBookBundleDTO } from './dto/update-book-bundle.dto';

const bundleInclude = {
  items: {
    include: {
      book: {
        select: {
          id: true,
          title: true,
          slug: true,
          authorName: true,
          coverImageUrl: true,
          salePrice: true,
          stock: true,
          availability: true,
          preOrderReleaseDate: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.BookBundleInclude;

type BundleWithItems = Prisma.BookBundleGetPayload<{
  include: typeof bundleInclude;
}>;

@Injectable()
export class BookBundlesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAdmin() {
    const bundles = await this.prisma.bookBundle.findMany({
      include: bundleInclude,
      orderBy: { createdAt: 'desc' },
    });
    return { data: bundles.map((bundle) => this.present(bundle)) };
  }

  async findPublic() {
    const bundles = await this.prisma.bookBundle.findMany({
      where: {
        isActive: true,
        items: { every: { book: { status: BookStatus.PUBLISHED } } },
      },
      include: bundleInclude,
      orderBy: { createdAt: 'desc' },
    });
    return {
      data: bundles
        .map((bundle) => this.present(bundle))
        .filter((bundle) => bundle.isAvailable),
    };
  }

  async findPublicBySlug(slug: string) {
    const bundle = await this.prisma.bookBundle.findFirst({
      where: {
        slug,
        isActive: true,
        items: { every: { book: { status: BookStatus.PUBLISHED } } },
      },
      include: bundleInclude,
    });
    if (!bundle) throw new NotFoundException('Book package not found');
    return { data: this.present(bundle) };
  }

  async create(input: CreateBookBundleDTO) {
    const data = await this.validatedData(input);
    const slug = `${slugify(input.title, 36) || 'bundle'}-${randomToken(3)}`;
    const bundle = await this.prisma.bookBundle.create({
      data: {
        ...data,
        title: input.title.trim(),
        slug,
        items: { create: input.bookIds.map((bookId) => ({ bookId })) },
      },
      include: bundleInclude,
    });
    return { data: this.present(bundle) };
  }

  async update(id: string, input: UpdateBookBundleDTO) {
    const current = await this.prisma.bookBundle.findUnique({
      where: { id },
      include: bundleInclude,
    });
    if (!current) throw new NotFoundException('Book package not found');
    if (
      input.isActive !== undefined &&
      Object.keys(input).every((key) => key === 'isActive')
    ) {
      const bundle = await this.prisma.bookBundle.update({
        where: { id },
        data: { isActive: input.isActive },
        include: bundleInclude,
      });
      return { data: this.present(bundle) };
    }

    const bookIds = input.bookIds ?? current.items.map((item) => item.bookId);
    const combined: CreateBookBundleDTO = {
      title: input.title ?? current.title,
      description: input.description ?? current.description,
      coverImageUrl:
        input.coverImageUrl !== undefined
          ? input.coverImageUrl
          : current.coverImageUrl,
      bookIds,
      discountType:
        input.discountType ??
        (current.discountType as 'PERCENTAGE' | 'FIXED_PRICE'),
      discountValue: input.discountValue ?? Number(current.discountValue),
      isActive: input.isActive ?? current.isActive,
    };
    const data = await this.validatedData(combined);
    const bundle = await this.prisma.$transaction(async (transaction) => {
      await transaction.bookBundle.update({
        where: { id },
        data: {
          title: combined.title,
          ...data,
          ...(input.bookIds
            ? {
                items: {
                  deleteMany: {},
                  create: bookIds.map((bookId) => ({ bookId })),
                },
              }
            : {}),
        },
      });
      return transaction.bookBundle.findUniqueOrThrow({
        where: { id },
        include: bundleInclude,
      });
    });
    return { data: this.present(bundle) };
  }

  private async validatedData(input: CreateBookBundleDTO) {
    if (input.bookIds.length < 2) {
      throw new BadRequestException(
        'Select at least 2 published books for the package',
      );
    }
    if (new Set(input.bookIds).size !== input.bookIds.length) {
      throw new BadRequestException('Package books must be unique');
    }
    const books = await this.prisma.book.findMany({
      where: {
        id: { in: input.bookIds },
        status: BookStatus.PUBLISHED,
      },
      select: { id: true, salePrice: true },
    });
    if (books.length !== input.bookIds.length) {
      throw new BadRequestException(
        'Select at least 2 published books for the package',
      );
    }
    const basePrice = books.reduce(
      (sum, book) => sum.plus(book.salePrice),
      new Prisma.Decimal(0),
    );
    if (basePrice.lessThanOrEqualTo(0)) {
      throw new BadRequestException(
        'Selected books must have a positive combined price',
      );
    }
    const discountValue = new Prisma.Decimal(input.discountValue);
    if (input.discountType === 'PERCENTAGE' && discountValue.greaterThan(100)) {
      throw new BadRequestException('Percentage discount cannot exceed 100');
    }
    if (
      input.discountType === 'FIXED_PRICE' &&
      discountValue.greaterThanOrEqualTo(basePrice)
    ) {
      throw new BadRequestException(
        'Package price must be less than the books total',
      );
    }
    return {
      description: input.description?.trim() || null,
      coverImageUrl: input.coverImageUrl?.trim() || null,
      discountType:
        input.discountType === 'PERCENTAGE'
          ? BundleDiscountType.PERCENTAGE
          : BundleDiscountType.FIXED_PRICE,
      discountValue,
      isActive: input.isActive ?? true,
    };
  }

  private present(bundle: BundleWithItems) {
    const basePrice = bundle.items.reduce(
      (sum, item) => sum.plus(item.book.salePrice),
      new Prisma.Decimal(0),
    );
    const bundlePrice =
      bundle.discountType === BundleDiscountType.PERCENTAGE
        ? basePrice
            .mul(new Prisma.Decimal(100).minus(bundle.discountValue))
            .div(100)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        : bundle.discountValue.greaterThan(basePrice)
          ? basePrice
          : bundle.discountValue;
    const savings = basePrice.minus(bundlePrice);
    const maxQuantity = bundle.items.length
      ? Math.min(...bundle.items.map((item) => item.book.stock))
      : 0;
    return {
      id: bundle.id,
      title: bundle.title,
      slug: bundle.slug,
      description: bundle.description,
      coverImageUrl: bundle.coverImageUrl,
      discountType: bundle.discountType,
      discountValue: Number(bundle.discountValue),
      isActive: bundle.isActive,
      basePrice: Number(basePrice),
      bundlePrice: Number(bundlePrice),
      savings: Number(savings),
      maxQuantity,
      isAvailable:
        bundle.items.length >= 2 &&
        bundle.items.every((item) => item.book.stock > 0),
      items: bundle.items.map(({ book }) => ({
        id: book.id,
        title: book.title,
        slug: book.slug,
        authorName: book.authorName,
        coverImageUrl: book.coverImageUrl,
        salePrice: Number(book.salePrice),
        stock: book.stock,
        availability: book.availability,
        preOrderReleaseDate: book.preOrderReleaseDate,
      })),
      createdAt: bundle.createdAt,
      updatedAt: bundle.updatedAt,
    };
  }
}
