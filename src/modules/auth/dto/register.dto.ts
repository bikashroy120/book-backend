import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';

/** Trims a string and turns an empty one into "not given". */
const optionalTrimmed = (value: unknown, lowerCase = false) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return lowerCase ? trimmed.toLowerCase() : trimmed;
};

/** A reader signs up with an email address, a phone number or both. */
export class RegisterDTO {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Transform(({ value }: { value: unknown }) => optionalTrimmed(value, true))
  @ValidateIf((input: RegisterDTO) => input.email !== undefined || !input.phone)
  @IsEmail({}, { message: 'Give an email address or a phone number' })
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => optionalTrimmed(value))
  @IsString()
  @Matches(/^01[3-9]\d{8}$/, {
    message: 'Phone must be a valid Bangladesh mobile number',
  })
  phone?: string;

  @IsString()
  @MinLength(8)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'Password must contain at least one letter and one number',
  })
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}
