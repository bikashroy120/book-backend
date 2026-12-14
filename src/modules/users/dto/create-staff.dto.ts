import { Transform, Type } from 'class-transformer';
import { UserRole } from '@prisma/client';
import {
  IsDate,
  IsEmail,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';

export class CreateStaffDTO {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(/^01[3-9]\d{8}$/, {
    message: 'Phone must be a valid Bangladesh mobile number',
  })
  phone?: string | null;

  @IsIn([UserRole.WORKER, UserRole.MODERATOR, UserRole.ADMIN])
  role!: UserRole;

  /** Initial password set by the admin. When omitted, one is generated and returned once. */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'Password must contain at least one letter and one number',
  })
  password?: string;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  jobTitle?: string;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  department?: string;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  joinedAt?: Date;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  shiftStart?: string;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  shiftEnd?: string;

  @ValidateIf((object: CreateStaffDTO) => object.role === UserRole.WORKER)
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000000)
  monthlySalary?: number;
}
