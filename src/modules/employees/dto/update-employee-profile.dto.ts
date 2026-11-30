import { Transform } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';

export class UpdateEmployeeProfileDTO {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  jobTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  department?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  shiftStart?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  shiftEnd?: string | null;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000000)
  monthlySalary?: number | null;
}
