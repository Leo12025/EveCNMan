import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateVisitorRuleDto {
  @IsIn(['character', 'corporation', 'alliance'])
  scope: 'character' | 'corporation' | 'alliance';

  @IsInt()
  @Min(1)
  targetId: number;

  @IsOptional() @IsString() @MaxLength(128)
  targetName?: string;

  @IsIn(['allow', 'warn', 'red'])
  action: 'allow' | 'warn' | 'red';

  @IsOptional() @IsInt()
  priority?: number;

  @IsOptional() @IsBoolean()
  enabled?: boolean;

  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}

export class UpdateVisitorRuleDto {
  @IsOptional() @IsIn(['character', 'corporation', 'alliance'])
  scope?: 'character' | 'corporation' | 'alliance';

  @IsOptional() @IsInt() @Min(1)
  targetId?: number;

  @IsOptional() @IsString() @MaxLength(128)
  targetName?: string;

  @IsOptional() @IsIn(['allow', 'warn', 'red'])
  action?: 'allow' | 'warn' | 'red';

  @IsOptional() @IsInt()
  priority?: number;

  @IsOptional() @IsBoolean()
  enabled?: boolean;

  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}
