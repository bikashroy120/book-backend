import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { normalizeIsbn } from '../../../common/utils/isbn';

const ISBN_MESSAGE =
  'isbn must be a valid ISBN-10 or ISBN-13 (check the digits, e.g. 978-984-...)';

/** Stores the ISBN-13 digits; an invalid number is left as typed so it fails. */
const toIsbn13 = ({ value }: { value: unknown }) =>
  typeof value === 'string' || typeof value === 'number'
    ? (normalizeIsbn(value) ?? value)
    : value;

/** Required ISBN (new books). */
export const IsbnRequired = () =>
  applyDecorators(
    Transform(toIsbn13),
    IsString({ message: 'isbn is required' }),
    Matches(/^97[89]\d{10}$/, { message: ISBN_MESSAGE }),
  );

/** ISBN on update: may be changed but never removed. */
export const IsbnOnUpdate = () =>
  applyDecorators(
    ValidateIf((_object, value) => value !== undefined),
    Transform(toIsbn13),
    IsString({ message: 'isbn cannot be removed' }),
    Matches(/^97[89]\d{10}$/, { message: ISBN_MESSAGE }),
  );

/** Translator name; blank clears it. */
export const TranslatorName = () =>
  applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() || null : value,
    ),
    IsString(),
    MaxLength(200),
  );
