import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';

export class CreateSalaryCostDTO {
  @IsString()
  @MinLength(1)
  employeeId!: string;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @Type(() => Date)
  @IsDate()
  date!: Date;

  /** Payment kind shown in the ledger, e.g. Salary, Bonus, Allowance. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
