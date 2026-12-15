import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Leave apiKey out (or blank) to keep the saved key. */
export class UpdateFraudCheckSettingsDTO {
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() sandbox?: boolean;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  apiKey?: string;

  @IsOptional() @IsBoolean() clearApiKey?: boolean;

  /** How long a result is reused before FraudBD is asked again. */
  @IsOptional() @IsInt() @Min(1) @Max(720) cacheHours?: number;
}

export class FraudCheckPhoneDTO {
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  phone!: string;

  @IsOptional() @IsBoolean() refresh?: boolean;
}

export class FraudCheckOrderDTO {
  @IsOptional() @IsBoolean() refresh?: boolean;
}

export class FraudLookupOrdersDTO {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  orderIds!: string[];
}

export class FraudLookupPhonesDTO {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  phones!: string[];
}
