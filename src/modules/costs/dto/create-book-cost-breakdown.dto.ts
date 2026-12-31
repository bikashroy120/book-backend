import { ProductionCostType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDate,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';

/** Every type except FULL, which already covers the whole book. */
const breakdownTypes = Object.values(ProductionCostType).filter(
  (type) => type !== ProductionCostType.FULL,
);

export class BookCostBreakdownItemDTO {
  @IsIn(breakdownTypes)
  productionType!: ProductionCostType;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  /** Optional vendor / payee label (e.g. bindery or press name). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** Several production costs of one book, saved together or not at all. */
export class CreateBookCostBreakdownDTO {
  @IsString()
  @MinLength(1)
  bookId!: string;

  @Type(() => Date)
  @IsDate()
  date!: Date;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((item: BookCostBreakdownItemDTO) => item?.productionType, {
    message: 'Each productionType can be used only once',
  })
  @ValidateNested({ each: true })
  @Type(() => BookCostBreakdownItemDTO)
  items!: BookCostBreakdownItemDTO[];
}
