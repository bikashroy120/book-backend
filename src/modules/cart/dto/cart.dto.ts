import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CartItemDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  bookId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity!: number;
}

/** The whole cart; it replaces what was saved before. */
export class ReplaceCartDTO {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CartItemDTO)
  items!: CartItemDTO[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CartBundleItemDTO)
  bundles?: CartBundleItemDTO[];
}

export class CartBundleItemDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  bundleId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity!: number;
}
