import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SubmitVisitorDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpdateVisitorStatusDto {
  @IsIn(['pending', 'confirmed', 'dismissed'])
  status: 'pending' | 'confirmed' | 'dismissed';
}
