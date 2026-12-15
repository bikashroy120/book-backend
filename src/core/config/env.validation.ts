import { plainToInstance, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  Matches,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  validateSync,
} from 'class-validator';

class EnvironmentVariables {
  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  PORT = 3000;

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX?: number;

  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  FRONTEND_URL!: string;

  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  @IsString()
  @IsNotEmpty()
  ACCESS_TOKEN_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^[1-9]\d*[smhd]$/)
  ACCESS_TOKEN_EXPIRES = '15m';

  @IsString()
  @IsNotEmpty()
  REFRESH_TOKEN_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^[1-9]\d*[smhd]$/)
  REFRESH_TOKEN_EXPIRES = '7d';

  @IsString()
  @IsNotEmpty()
  UPLOAD_DIR = process.env.VERCEL ? '/tmp/uploads' : './uploads';

  @IsString()
  @IsNotEmpty()
  MAIL_FROM!: string;

  /**
   * Email delivery (all optional). Mistakes here never stop the server:
   * MailService reports them on the admin Email page and only logs mail.
   * MAIL_PROVIDER: console | smtp | resend | brevo | sendgrid (else detected).
   */
  @IsOptional() @IsString() MAIL_PROVIDER?: string;
  /** Roles asked to verify their email, e.g. "AUTHOR". Default: none. */
  @IsOptional() @IsString() EMAIL_VERIFICATION_ROLES?: string;
  @IsOptional() @IsString() MAIL_REPLY_TO?: string;
  @IsOptional() @IsString() SMTP_HOST?: string;
  @IsOptional() @IsString() SMTP_PORT?: string;
  @IsOptional() @IsString() SMTP_SECURE?: string;
  @IsOptional() @IsString() SMTP_USER?: string;
  @IsOptional() @IsString() SMTP_PASS?: string;
  @IsOptional() @IsString() RESEND_API_KEY?: string;
  @IsOptional() @IsString() BREVO_API_KEY?: string;
  @IsOptional() @IsString() SENDGRID_API_KEY?: string;

  /**
   * Where uploads are stored: "cloudinary" (default) or "local" (this
   * server's UPLOAD_DIR, served from PUBLIC_URL/uploads/...).
   */
  @IsOptional()
  @IsIn(['cloudinary', 'local'])
  STORAGE_DRIVER?: 'cloudinary' | 'local';

  /** Public address of this API (no /api/v1), e.g. https://api.example.com */
  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  PUBLIC_URL?: string;

  /** Required when STORAGE_DRIVER is cloudinary (the default). */
  @IsOptional()
  @IsString()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_KEY?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_SECRET?: string;

  @IsOptional()
  @IsString()
  @Matches(/^.{32,}$/)
  CRON_SECRET?: string;

  /**
   * Encrypts courier API credentials at rest. Optional: when unset, a key is
   * derived from ACCESS_TOKEN_SECRET (rotating that secret then requires
   * re-entering courier credentials).
   */
  @IsOptional()
  @IsString()
  @Matches(/^.{32,}$/)
  COURIER_ENCRYPTION_KEY?: string;

  /** FraudBD API key; the key saved in Settings → Fraud Check wins. */
  @IsOptional()
  @IsString()
  FRAUDBD_API_KEY?: string;
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  const invalidFields = errors.map((error) => error.property);
  invalidFields.push(...storageProblems(validatedConfig));

  if (invalidFields.length > 0) {
    throw new Error(
      `Invalid environment configuration: ${invalidFields.join(', ')}`,
    );
  }

  return validatedConfig;
}

/** Keys the chosen STORAGE_DRIVER cannot work without. */
function storageProblems(config: EnvironmentVariables): string[] {
  if (config.STORAGE_DRIVER === 'local') {
    // Files are linked from another domain (the frontend), so the URL must be absolute.
    return config.PUBLIC_URL
      ? []
      : ['PUBLIC_URL (needed for STORAGE_DRIVER=local)'];
  }
  return (
    [
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ] as const
  ).filter((key) => !config[key]?.trim());
}
