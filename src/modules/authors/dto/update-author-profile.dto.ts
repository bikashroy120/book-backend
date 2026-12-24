import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const socialUrlOptions = {
  protocols: ['http', 'https'],
  require_protocol: true,
  require_tld: false,
};

export class UpdateAuthorProfileDTO {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  bio?: string | null;

  @IsOptional()
  @IsUrl(socialUrlOptions)
  facebookUrl?: string | null;

  @IsOptional()
  @IsUrl(socialUrlOptions)
  instagramUrl?: string | null;

  @IsOptional()
  @IsUrl(socialUrlOptions)
  websiteUrl?: string | null;

  /** The author's photo: an uploaded image link (POST /upload/image), or null to remove it. */
  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(2048)
  @Matches(/^(?:https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._%/-]+)$/, {
    message: 'avatarUrl must be an uploaded image link',
  })
  avatarUrl?: string | null;
}
