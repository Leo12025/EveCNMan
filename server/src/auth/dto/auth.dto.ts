import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class PasswordLoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password: string;
}

export class MockLoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  username?: string;
}

export class CallbackUrlDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^https?:\/\//, { message: '请粘贴以 http(s):// 开头的完整授权回调 URL' })
  url: string;
}

export class SwitchToPlatformDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\S+$/, { message: '用户名不能包含空白字符' })
  @MaxLength(64)
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\S+$/, { message: '用户名不能包含空白字符' })
  @MaxLength(64)
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class SsoLoginDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^https?:\/\//, { message: '请粘贴以 http(s):// 开头的完整授权回调 URL' })
  url: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}

export class SetPasswordDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword: string;
}
