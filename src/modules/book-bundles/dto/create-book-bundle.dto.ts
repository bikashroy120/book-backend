import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateBookBundleDTO {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  coverImageUrl?: string | null;

  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  bookIds!: string[];

  @IsIn(['PERCENTAGE', 'FIXED_PRICE'])
  discountType!: 'PERCENTAGE' | 'FIXED_PRICE';

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000)
  discountValue!: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
