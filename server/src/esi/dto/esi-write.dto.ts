import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const MAIL_RECIPIENT_TYPES = ['character', 'corporation', 'alliance', 'mailing_list'];
const CALENDAR_RESPONSES = ['accepted', 'declined', 'tentative'];
const UI_WINDOWS = ['information', 'contract', 'marketdetails', 'newmail'];
const FLEET_ROLES = ['fleet_commander', 'wing_commander', 'squad_commander', 'squad_member'];

class MailRecipientDto {
  @IsInt() recipient_id: number;
  @IsIn(MAIL_RECIPIENT_TYPES) recipient_type: string;
}

export class MailActionDto {
  @IsIn(['send', 'read', 'delete', 'label']) action: 'send' | 'read' | 'delete' | 'label';

  @IsOptional() @IsInt() mailId?: number;

  @IsOptional() @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => MailRecipientDto)
  recipients?: MailRecipientDto[];

  @IsOptional() @IsString() @MaxLength(200) subject?: string;
  @IsOptional() @IsString() @MaxLength(20000) body?: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) labelIds?: number[];
}

export class CalendarActionDto {
  @IsIn(['respond', 'create', 'update', 'delete']) action: 'respond' | 'create' | 'update' | 'delete';
  @IsOptional() @IsInt() eventId?: number;
  @IsOptional() @IsIn(CALENDAR_RESPONSES) response?: string;
  @IsOptional() @IsString() @MaxLength(255) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsString() date?: string;
  @IsOptional() @IsInt() @Min(0) duration?: number;
}

export class UiActionDto {
  @IsIn(['openWindow', 'waypoint']) action: 'openWindow' | 'waypoint';
  @IsOptional() @IsIn(UI_WINDOWS) window?: string;
  @IsOptional() @IsInt() targetId?: number;
  @IsOptional() @IsInt() destinationId?: number;
  @IsOptional() @IsBoolean() clearOtherWaypoints?: boolean;
  @IsOptional() @IsBoolean() addToBeginning?: boolean;
}

export class ContactActionDto {
  @IsIn(['add', 'update', 'delete']) action: 'add' | 'update' | 'delete';
  @IsOptional() @IsArray() @ArrayNotEmpty() @IsInt({ each: true }) contactIds?: number[];
  @IsOptional() @IsNumber() @Min(-10) @Max(10) standing?: number;
}

class FittingItemDto {
  @IsInt() flag: number;
  @IsInt() quantity: number;
  @IsInt() type_id: number;
}

export class FittingActionDto {
  @IsIn(['create', 'delete']) action: 'create' | 'delete';
  @IsOptional() @IsInt() fittingId?: number;
  @IsOptional() @IsString() @MaxLength(255) name?: string;
  @IsOptional() @IsInt() shipTypeId?: number;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FittingItemDto) items?: FittingItemDto[];
}

export class FleetActionDto {
  @IsIn([
    'create', 'disband', 'invite', 'kick', 'setRole', 'update',
    'addWing', 'deleteWing', 'renameWing', 'addSquad', 'deleteSquad', 'renameSquad',
  ])
  action: string;
  @IsOptional() @IsInt() fleetId?: number;
  @IsOptional() @IsInt() memberId?: number;
  @IsOptional() @IsInt() wingId?: number;
  @IsOptional() @IsInt() squadId?: number;
  @IsOptional() @IsIn(FLEET_ROLES) role?: string;
  @IsOptional() @IsString() @MaxLength(255) name?: string;
  @IsOptional() @IsString() @MaxLength(4000) motd?: string;
  @IsOptional() @IsBoolean() isFreeMove?: boolean;
}

export class ToggleFlagDto {
  @IsBoolean() enabled: boolean;
}

export class AuditQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() characterId?: number;
  @IsOptional() @Type(() => Number) @IsInt() limit?: number;
}
