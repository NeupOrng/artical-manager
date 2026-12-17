import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateNested,
  type ValidationArguments,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class TenantAdminSummaryDto {
  @ApiProperty() authorId!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) username!: string | null;
  @ApiProperty() name!: string;
}

/**
 * A site as the operator sees it. Deliberately not the dashboard's
 * `TenantSummaryDto` (readership figures) — see the note on that class.
 */
export class TenantAdminDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() domain!: string;
  @ApiProperty() nicheLabel!: string;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The site\'s API client id. Null = no credentials yet; regenerate to create them.',
  })
  hydraClientId!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: TenantAdminSummaryDto,
    description: 'The site\'s one admin. Null = none appointed yet.',
  })
  admin!: TenantAdminSummaryDto | null;
  @ApiProperty({ description: 'People with access, including deactivated.' }) authorCount!: number;
  @ApiProperty() publishedCount!: number;
  @ApiProperty() draftCount!: number;
}

export class TenantAdminListDto {
  @ApiProperty({ type: [TenantAdminDto] }) data!: TenantAdminDto[];
}

export class CreateTenantDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ maxLength: 253, example: 'news.example.com', description: 'A bare hostname.' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(253)
  domain!: string;

  @ApiProperty({ maxLength: 60, example: 'Technology' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  nicheLabel!: string;
}

/** PATCH semantics: omitted fields are untouched. */
export class UpdateTenantDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 253 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(253)
  domain?: string;

  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  nicheLabel?: string;
}

export class SiteCredentialsDto {
  @ApiProperty() clientId!: string;
  @ApiProperty({
    description: 'SHOWN ONCE. It is never stored and cannot be read back — only regenerated.',
  })
  clientSecret!: string;
}

export class CreatedTenantDto {
  @ApiProperty({ type: TenantAdminDto }) tenant!: TenantAdminDto;
  @ApiProperty({ type: SiteCredentialsDto, description: 'Shown once.' })
  credentials!: SiteCredentialsDto;
}

export class InviteAdminDto {
  @ApiProperty({ example: 'nina-sato' })
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  username!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

/**
 * Exactly one of `authorId` / `invite`. The check hangs off `invite`, which has
 * no IsOptional, so it runs whether or not the field was sent.
 */
function ExactlyOneOfAuthorOrInvite(): PropertyDecorator {
  return ValidateBy({
    name: 'exactlyOneOfAuthorOrInvite',
    validator: {
      validate: (_value: unknown, args?: ValidationArguments) => {
        const o = args?.object as { authorId?: unknown; invite?: unknown };
        return (o.authorId !== undefined) !== (o.invite !== undefined);
      },
      defaultMessage: () => 'Send exactly one of authorId or invite.',
    },
  });
}

export class AppointAdminDto {
  @ApiPropertyOptional({ description: 'Promote an existing author of THIS site.' })
  @IsOptional()
  @IsUUID()
  authorId?: string;

  @ApiPropertyOptional({ type: InviteAdminDto, description: 'Invite a new person as the site admin.' })
  @ExactlyOneOfAuthorOrInvite()
  @ValidateNested()
  @Type(() => InviteAdminDto)
  invite?: InviteAdminDto;
}

export class AdminInviteLinkDto {
  @ApiProperty({ description: 'Single-use link for setting a first password. Shown once.' })
  link!: string;
  @ApiProperty({ description: 'ISO 8601 UTC.' }) expiresAt!: string;
}

export class AppointedAdminDto {
  @ApiProperty({ type: TenantAdminSummaryDto }) admin!: TenantAdminSummaryDto;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Demoted to editor by this appointment. Null = there was none.',
  })
  previousAdminId!: string | null;
  @ApiPropertyOptional({ type: AdminInviteLinkDto, description: 'Present only when a new person was invited.' })
  invite?: AdminInviteLinkDto;
}
