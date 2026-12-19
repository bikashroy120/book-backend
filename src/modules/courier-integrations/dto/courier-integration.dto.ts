import { applyDecorators } from '@nestjs/common';
import { CourierProvider } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDTO } from '../../../common/dto/pagenation.dto';
import { numberInput } from '../../books/dto/number-input.transform';
import { DELIVERY_ZONES, type DeliveryZone } from '../providers/rate-table';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Leave a secret blank to keep the saved value. */
export class CourierCredentialsDTO {
  // Steadfast
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) apiKey?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) secretKey?: string;
  // Pathao
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) clientId?: string;
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  clientSecret?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) username?: string;
  @IsOptional() @IsString() @MaxLength(200) password?: string;
}

/** A taka amount on the rate card; null clears it. */
const rate = () =>
  applyDecorators(
    IsOptional(),
    Transform(numberInput),
    IsNumber({ maxDecimalPlaces: 2 }),
    Min(0),
    Max(100_000),
  );

/** The merchant's rate card, for couriers without a price API (Steadfast). */
export class RateCardDTO {
  @rate() insideDhaka?: number | null;
  @rate() subDhaka?: number | null;
  @rate() outsideDhaka?: number | null;
  @rate() extraPerKg?: number | null;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.1)
  @Max(10)
  baseWeight?: number | null;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10)
  codPercent?: number | null;
}

/** Non-secret defaults used when booking a parcel. */
export class CourierSettingsDTO {
  @IsOptional()
  @Transform(numberInput)
  @IsInt()
  @Min(1)
  storeId?: number | null;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([48, 12])
  deliveryType?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([1, 2])
  itemType?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber()
  @Min(0.5)
  @Max(10)
  itemWeight?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => RateCardDTO)
  rates?: RateCardDTO;
}

export class UpdateCourierIntegrationDTO {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  sandbox?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => CourierCredentialsDTO)
  credentials?: CourierCredentialsDTO;

  @IsOptional()
  @ValidateNested()
  @Type(() => CourierSettingsDTO)
  settings?: CourierSettingsDTO;
}

export class SetCourierStatusDTO {
  @IsBoolean()
  isActive!: boolean;
}

const BD_PHONE = /^01[3-9]\d{8}$/;
const phoneInput = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value.replace(/[\s-]/g, '').replace(/^(\+?88)/, '')
    : value;

export class CreateShipmentDTO {
  @IsString()
  @MinLength(1)
  orderId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  fulfillmentId?: string;

  @IsEnum(CourierProvider)
  provider!: CourierProvider;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  recipientName!: string;

  @Transform(phoneInput)
  @Matches(BD_PHONE, {
    message: 'recipientPhone must be an 11-digit BD number',
  })
  recipientPhone!: string;

  @IsOptional()
  @Transform(phoneInput)
  @Matches(BD_PHONE, {
    message: 'alternativePhone must be an 11-digit BD number',
  })
  alternativePhone?: string;

  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(220)
  recipientAddress!: string;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  codAmount!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(250)
  note?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(250)
  itemDescription?: string;

  // Pathao only
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) storeId?: number;
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) cityId?: number;
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) zoneId?: number;
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) areaId?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([48, 12])
  deliveryType?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([1, 2])
  itemType?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsInt()
  @Min(1)
  @Max(100)
  itemQuantity?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber()
  @Min(0.5)
  @Max(10)
  itemWeight?: number;
}

export class ShipmentsQueryDTO extends PaginationDTO {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  orderId?: string;

  @IsOptional()
  @IsEnum(CourierProvider)
  provider?: CourierProvider;
}

export class BulkShipmentDTO {
  @IsEnum(CourierProvider)
  provider!: CourierProvider;

  /** Kept small so each request finishes well inside serverless time limits. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  orderIds!: string[];
}

/** Delivery charge quote before booking. */
export class CourierQuoteDTO {
  @IsEnum(CourierProvider)
  provider!: CourierProvider;

  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  codAmount!: number;

  @IsOptional()
  @Transform(numberInput)
  @IsNumber()
  @Min(0.1)
  @Max(30)
  itemWeight?: number;

  // Rate card couriers (Steadfast): zone, or an address to guess it from.
  @IsOptional()
  @IsIn(DELIVERY_ZONES)
  zone?: DeliveryZone;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  address?: string;

  // Pathao price plan
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) storeId?: number;
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) cityId?: number;
  @IsOptional() @Transform(numberInput) @IsInt() @Min(1) zoneId?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([48, 12])
  deliveryType?: number;

  @IsOptional()
  @Transform(numberInput)
  @IsIn([1, 2])
  itemType?: number;
}

export class CancelShipmentDTO {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  reason?: string;

  /** Also cancel the order (restocks its items). */
  @IsOptional()
  @IsBoolean()
  cancelOrder?: boolean;

  /**
   * For couriers without a cancel API (Steadfast): staff confirm they have
   * already cancelled the parcel in the courier's own panel.
   */
  @IsOptional()
  @IsBoolean()
  cancelledInPanel?: boolean;
}
