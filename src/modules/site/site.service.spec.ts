import { BookStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { SiteService } from './site.service';

function setup(options: {
  foundedYear?: unknown;
  earliestPublishYear?: number | null;
  contactInfo?: unknown;
}) {
  const settingRows: Record<string, unknown> = {};
  if (options.foundedYear !== undefined)
    settingRows.founded_year = options.foundedYear;
  if (options.contactInfo !== undefined)
    settingRows.contact_info = options.contactInfo;

  const prisma = {
    book: {
      count: jest.fn().mockResolvedValue(120),
      findMany: jest
        .fn()
        .mockResolvedValue([
          { authorName: 'Ka' },
          { authorName: 'Kha' },
          { authorName: 'Ga' },
        ]),
      aggregate: jest.fn().mockResolvedValue({
        _min: { publishYear: options.earliestPublishYear ?? null },
      }),
    },
    user: { count: jest.fn().mockResolvedValue(4500) },
    setting: {
      findUnique: jest.fn(({ where }: { where: { key: string } }) =>
        Promise.resolve(
          where.key in settingRows
            ? { key: where.key, value: settingRows[where.key] }
            : null,
        ),
      ),
    },
  };
  const settings = new SettingsService(prisma as unknown as PrismaService);
  const service = new SiteService(prisma as unknown as PrismaService, settings);
  return { service, prisma };
}

describe('SiteService.getStats', () => {
  const now = new Date('2026-12-24T00:00:00Z');

  it('counts published books, their authors and readers', async () => {
    const { service, prisma } = setup({ foundedYear: 2015 });

    const stats = await service.getStats(now);

    expect(stats).toEqual({
      publishedBooks: 120,
      authors: 3,
      readers: 4500,
      foundedYear: 2015,
      years: 11,
    });
    expect(prisma.book.count).toHaveBeenCalledWith({
      where: { status: BookStatus.PUBLISHED },
    });
    expect(prisma.book.findMany).toHaveBeenCalledWith({
      where: { status: BookStatus.PUBLISHED },
      distinct: ['authorName'],
      select: { authorName: true },
    });
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { role: UserRole.USER },
    });
  });

  it('falls back to the oldest published book when no founding year is set', async () => {
    const { service } = setup({ earliestPublishYear: 2019 });

    const stats = await service.getStats(now);

    expect(stats.foundedYear).toBe(2019);
    expect(stats.years).toBe(7);
  });

  it('reports zero years when nothing tells the founding year', async () => {
    const { service } = setup({});

    const stats = await service.getStats(now);

    expect(stats.foundedYear).toBeNull();
    expect(stats.years).toBe(0);
  });
});

describe('SiteService.getContactInfo', () => {
  it('returns every contact field, empty until an admin fills it in', async () => {
    const { service } = setup({});

    const info = await service.getContactInfo();

    expect(info).toEqual({
      phone: '',
      email: '',
      whatsapp: '',
      address: '',
      officeHours: '',
      mapUrl: '',
      facebookUrl: '',
      youtubeUrl: '',
      instagramUrl: '',
    });
  });

  it('merges what the admin saved over the empty fields', async () => {
    const { service } = setup({
      contactInfo: { phone: '01712345678', address: 'Banglabazar, Dhaka' },
    });

    const info = await service.getContactInfo();

    expect(info).toMatchObject({
      phone: '01712345678',
      address: 'Banglabazar, Dhaka',
      email: '',
    });
  });
});

describe('SettingsService contact_info and founded_year', () => {
  const service = new SettingsService({
    setting: { upsert: jest.fn((args: unknown) => Promise.resolve(args)) },
  } as unknown as PrismaService);

  it('stores contact fields as trimmed text', async () => {
    const result = (await service.upsert('contact_info', {
      phone: ' 01712345678 ',
      email: 'info@example.com',
    })) as unknown as { create: { value: unknown } };
    expect(result.create.value).toEqual({
      phone: '01712345678',
      email: 'info@example.com',
    });
  });

  it('rejects contact fields that are not text', async () => {
    await expect(
      service.upsert('contact_info', { phone: 1712345678 }),
    ).rejects.toThrow('contact_info.phone must be a string');
  });

  it('accepts only a plausible founding year', async () => {
    await expect(service.upsert('founded_year', 2015)).resolves.toBeDefined();
    await expect(service.upsert('founded_year', 1800)).rejects.toThrow(
      'founded_year',
    );
    await expect(service.upsert('founded_year', 2015.5)).rejects.toThrow(
      'founded_year',
    );
  });
});
