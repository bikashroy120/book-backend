import { PaymentMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { numberInput } from '../../books/dto/number-input.transform';
import { AddCounterPaymentDTO } from './add-counter-payment.dto';

const counterPaymentMethods = [
  PaymentMethod.CASH,
  PaymentMethod.BKASH,
  PaymentMethod.NAGAD,
  PaymentMethod.BANK,
] as const;

export class CounterOrderItemDTO {
  @IsString()
  @MinLength(1)
  bookId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  /** Overrides the order commission for this book. */
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionRate?: number | null;

  /** Flat discount on this line, after commission. */
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number | null;
}

export class CreateCounterOrderDTO {
  @IsString()
  @MinLength(1)
  shopId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  repName?: string | null;

  @ValidateNested({ each: true })
  @Type(() => CounterOrderItemDTO)
  @ArrayMinSize(1)
  items!: CounterOrderItemDTO[];

  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionRate?: number | null;

  /** Extra discount on the whole order, after commission. */
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number | null;

  /** Bill shown to the seller; the order is refused if the server disagrees. */
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  expectedTotal?: number | null;

  /** Single payment; ignored when `payments` is sent. */
  @IsOptional()
  @Transform(numberInput)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  paidAmount?: number;

  /** Money received now. Anything above this bill settles older dues. */
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AddCounterPaymentDTO)
  payments?: AddCounterPaymentDTO[];

  @IsIn(counterPaymentMethods)
  paymentMethod!: (typeof counterPaymentMethods)[number];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}
