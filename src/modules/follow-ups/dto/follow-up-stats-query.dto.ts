import { IsOptional, Matches } from 'class-validator';

export class FollowUpStatsQueryDTO {
  /** Day to report on (Asia/Dhaka), YYYY-MM-DD. Defaults to today. */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
    message: 'date must use YYYY-MM-DD format',
  })
  date?: string;
}
