import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateAuthorApplicationDTO {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(7)
  @MaxLength(24)
  phone?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  writingSince?: string;

  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  primaryGenre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  shortBio?: string;

  @IsString()
  @MinLength(20)
  @MaxLength(10000)
  writingSample!: string;

  // Keep the original API contract available for existing clients.
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(10000)
  introduction?: string;

  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(10000)
  motivation?: string;
}
