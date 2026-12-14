import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Admin-entered attendance for one day. Times are Asia/Dhaka wall-clock (HH:mm). */
export class ManualAttendanceDTO {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
    message: 'date must use YYYY-MM-DD format',
  })
  date!: string;

  @Matches(timePattern, { message: 'checkIn must use HH:mm format' })
  checkIn!: string;

  @IsOptional()
  @Matches(timePattern, { message: 'checkOut must use HH:mm format' })
  checkOut?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
