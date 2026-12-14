import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';

export class UpdateEmployeeProfileDTO {
  /** Bangladesh mobile number; send null or an empty string to clear it. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @ValidateIf((_object, value: unknown) => value !== null)
  @Matches(/^01[3-9]\d{8}$/, {
    message: 'Phone must be a valid Bangladesh mobile number',
  })
  phone?: string | null;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  joinedAt?: Date;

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
