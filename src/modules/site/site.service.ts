import { Injectable } from '@nestjs/common';
import { BookStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { SettingsService } from '../settings/settings.service';

/** Fields shown on the website's contact page, all text. */
export const contactInfoFields = [
  'phone',
  'email',
  'whatsapp',
  'address',
  'officeHours',
  'mapUrl',
  'facebookUrl',
  'youtubeUrl',
  'instagramUrl',
] as const;

export type SiteStats = {
  publishedBooks: number;
  /** Distinct author names across published books. */
  authors: number;
  /** Reader (customer) accounts. */
  readers: number;
  foundedYear: number | null;
  /** Full years since foundedYear; 0 when it is unknown. */
  years: number;
};

const published = { status: BookStatus.PUBLISHED };

@Injectable()
export class SiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** The numbers on the website's "about" strip. */
  async getStats(now = new Date()): Promise<SiteStats> {
    const [publishedBooks, authorNames, readers, foundedYear] =
      await Promise.all([
        this.prisma.book.count({ where: published }),
        // Most books carry only an author name, not a linked author profile.
        this.prisma.book.findMany({
          where: published,
          distinct: ['authorName'],
          select: { authorName: true },
        }),
        this.prisma.user.count({ where: { role: UserRole.USER } }),
        this.foundedYear(),
      ]);

    return {
      publishedBooks,
      authors: authorNames.length,
      readers,
      foundedYear,
      years:
        foundedYear === null ? 0 : Math.max(0, now.getFullYear() - foundedYear),
    };
  }

  /** Contact details set by an admin (PUT /settings/contact_info). */
  async getContactInfo(): Promise<Record<string, string>> {
    const saved = await this.settings.getValue('contact_info');
    const info: Record<string, string> = Object.fromEntries(
      contactInfoFields.map((field) => [field, '']),
    );
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      for (const [field, value] of Object.entries(saved)) {
        if (typeof value === 'string') info[field] = value;
      }
    }
    return info;
  }

  /** The admin's founded_year setting, else the oldest published book's year. */
  private async foundedYear(): Promise<number | null> {
    const saved = await this.settings.getValue('founded_year');
    if (typeof saved === 'number' && Number.isInteger(saved)) return saved;

    const oldest = await this.prisma.book.aggregate({
      where: published,
      _min: { publishYear: true },
    });
    return oldest._min.publishYear ?? null;
  }
}
