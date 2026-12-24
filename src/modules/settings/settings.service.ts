import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';

const publishingSections = [
  'originality_copyright',
  'content_guidelines',
  'formatting_cover_specs',
  'editorial_verification',
  'pricing_royalty_payment',
] as const;

const defaults: Record<string, Prisma.InputJsonValue> = {
  delivery_charges: { insideDhaka: 60, outsideDhaka: 120 },
  min_withdraw: 500,
  site_info: { siteName: 'Hosonta Prokashon' },
  publishing_terms: {
    sections: {
      originality_copyright: '',
      content_guidelines: '',
      formatting_cover_specs: '',
      editorial_verification: '',
      pricing_royalty_payment: '',
    },
  },
  home_sections: {
    sections: [
      {
        title: 'নতুন বইয়ের সম্ভার',
        source: 'newest',
        categoryId: '',
        enabled: true,
        limit: 20,
      },
      {
        title: 'বেস্ট সেলার বই',
        source: 'popular',
        categoryId: '',
        enabled: true,
        limit: 20,
      },
    ],
  },
};

const MAX_SITE_INFO_FIELDS = 30;
const MAX_SITE_INFO_LENGTH = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateSetting(key: string, value: unknown): Prisma.InputJsonValue {
  if (key === 'delivery_charges') {
    if (!isRecord(value)) {
      throw new BadRequestException('delivery_charges must be an object');
    }
    for (const field of ['insideDhaka', 'outsideDhaka']) {
      const charge = value[field];
      if (
        (typeof charge !== 'number' && typeof charge !== 'string') ||
        !/^\d+(?:\.\d{1,2})?$/.test(String(charge))
      ) {
        throw new BadRequestException(
          `${field} must be a non-negative amount with at most 2 decimals`,
        );
      }
    }
    return {
      insideDhaka: Number(value.insideDhaka),
      outsideDhaka: Number(value.outsideDhaka),
    };
  }

  if (key === 'min_withdraw') {
    if (
      (typeof value !== 'number' && typeof value !== 'string') ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(value))
    ) {
      throw new BadRequestException(
        'min_withdraw must be a non-negative amount with at most 2 decimals',
      );
    }
    return Number(value);
  }

  if (key === 'publishing_terms') {
    if (!isRecord(value) || !isRecord(value.sections)) {
      throw new BadRequestException(
        'publishing_terms must contain a sections object',
      );
    }
    const sections: Record<string, string> = {};
    for (const section of publishingSections) {
      const text = value.sections[section];
      if (typeof text !== 'string') {
        throw new BadRequestException(
          `publishing_terms.sections.${section} must be a string`,
        );
      }
      sections[section] = text;
    }
    return { sections };
  }

  if (key === 'home_sections') {
    if (!isRecord(value) || !Array.isArray(value.sections)) {
      throw new BadRequestException(
        'home_sections must contain a sections array',
      );
    }
    if (value.sections.length > 20) {
      throw new BadRequestException(
        'home_sections can contain at most 20 sections',
      );
    }
    const sections = value.sections.map((section) => {
      if (!isRecord(section)) {
        throw new BadRequestException('Each home section must be an object');
      }
      if (
        typeof section.title !== 'string' ||
        typeof section.source !== 'string' ||
        typeof section.enabled !== 'boolean'
      ) {
        throw new BadRequestException(
          'Home section title, source and enabled are required',
        );
      }
      const allowedSources = new Set([
        'newest',
        'popular',
        'preorder',
        'category',
      ]);
      if (!allowedSources.has(section.source)) {
        throw new BadRequestException('Invalid home section source');
      }
      if (
        section.source === 'category' &&
        typeof section.categoryId !== 'string'
      ) {
        throw new BadRequestException(
          'categoryId is required for category sections',
        );
      }
      const limit = typeof section.limit === 'number' ? section.limit : 20;
      if (!Number.isInteger(limit) || limit < 1 || limit > 48) {
        throw new BadRequestException(
          'Home section limit must be between 1 and 48',
        );
      }
      return {
        title: section.title.trim(),
        categoryId:
          typeof section.categoryId === 'string' ? section.categoryId : '',
        enabled: section.enabled,
        limit,
        source: section.source,
      };
    });
    return { sections };
  }

  if (key === 'site_info' || key === 'contact_info') {
    return validateTextFields(key, value);
  }

  if (key === 'founded_year') {
    const year = typeof value === 'string' ? Number(value) : value;
    if (
      typeof year !== 'number' ||
      !Number.isInteger(year) ||
      year < 1900 ||
      year > new Date().getFullYear()
    ) {
      throw new BadRequestException(
        'founded_year must be a year between 1900 and this year',
      );
    }
    return year;
  }

  if (!isSafeJsonValue(value)) {
    throw new BadRequestException('value must be valid JSON');
  }
  return value;
}

/** An object of short text fields, such as site_info or contact_info. */
function validateTextFields(
  key: string,
  value: unknown,
): Record<string, string> {
  if (!isRecord(value)) {
    throw new BadRequestException(`${key} must be an object`);
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_SITE_INFO_FIELDS) {
    throw new BadRequestException(
      `${key} can have at most ${MAX_SITE_INFO_FIELDS} fields`,
    );
  }
  const info: Record<string, string> = {};
  for (const [field, fieldValue] of entries) {
    if (typeof fieldValue !== 'string') {
      throw new BadRequestException(`${key}.${field} must be a string`);
    }
    if (fieldValue.length > MAX_SITE_INFO_LENGTH) {
      throw new BadRequestException(
        `${key}.${field} must be at most ${MAX_SITE_INFO_LENGTH} characters`,
      );
    }
    info[field] = fieldValue.trim();
  }
  return info;
}

function isSafeJsonValue(value: unknown): value is Prisma.InputJsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true;
  }
  if (Array.isArray(value)) return value.every(isSafeJsonValue);
  if (isRecord(value)) {
    return Object.values(value).every(isSafeJsonValue);
  }
  return false;
}

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPublicSettings() {
    const keys = [
      'delivery_charges',
      'site_info',
      'publishing_terms',
      'min_withdraw',
      'home_sections',
    ] as const;
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: [...keys] } },
      select: { key: true, value: true },
    });
    const values = new Map(rows.map((row) => [row.key, row.value]));
    return Object.fromEntries(
      keys.map((key) => [key, values.get(key) ?? defaults[key]]),
    );
  }

  /** A setting's stored value, or null when it was never saved. */
  async getValue(key: string): Promise<Prisma.JsonValue | null> {
    const setting = await this.prisma.setting.findUnique({
      where: { key },
      select: { key: true, value: true },
    });
    return setting ? setting.value : null;
  }

  async getByKey(key: string) {
    const setting = await this.prisma.setting.findUnique({
      where: { key },
      select: { key: true, value: true, updatedAt: true },
    });
    if (!setting) throw new NotFoundException('Setting not found');
    return setting;
  }

  async upsert(key: string, value: unknown) {
    const validated = validateSetting(key, value);
    return this.prisma.setting.upsert({
      where: { key },
      create: { key, value: validated },
      update: { value: validated },
      select: { key: true, value: true, updatedAt: true },
    });
  }
}
