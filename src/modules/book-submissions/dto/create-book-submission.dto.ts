import { CoverType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { TranslatorName } from '../../books/dto/book-identity.decorators';
import { numberInput } from '../../books/dto/number-input.transform';

export class CreateBookSubmissionDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(250)
  title!: string;

  @IsString()
  @MinLength(1)
  categoryId!: string;

  @IsString()
  @MinLength(1)
  publisherId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  authorName?: string;

  @TranslatorName()
  translatorName?: string | null;

  @IsOptional()
  @Transform(numberInput)
  @IsInt()
  @Min(1)
  totalPages?: number | null;

  @IsIn([CoverType.PAPERBACK, CoverType.HARDCOVER])
  coverType!: CoverType;

  @IsOptional()
  @Transform(numberInput)
  @IsInt()
  @Min(1000)
  @Max(9999)
  publishYear?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price!: number;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  coverImageUrl?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(2048, { each: true })
  imageUrls?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  samplePdfUrl?: string | null;
}
