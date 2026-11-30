import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AttendanceNoteDTO {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
