import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateEmployeeActivityDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  description!: string;
}
