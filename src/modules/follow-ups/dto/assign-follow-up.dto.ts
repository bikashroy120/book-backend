import { IsString, MinLength } from 'class-validator';

export class AssignFollowUpDTO {
  @IsString()
  @MinLength(1)
  assignedToId!: string;
}
