import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import type { PlatformTier } from '@core/author';
import { AdminInviteLinkDto } from './platform-tenant.dto';

const TIERS = ['super_admin', 'admin'] as const;

export class PlatformAdminDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty() name!: string;
  @ApiProperty() email!: string;
  @ApiPropertyOptional({
    enum: TIERS,
    nullable: true,
    description: 'From Keto. Null = no tier assigned; the operator can do nothing.',
  })
  tier!: PlatformTier | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ description: 'ISO 8601 UTC.' }) createdAt!: string;
}

export class PlatformAdminListDto {
  @ApiProperty({ type: [PlatformAdminDto] }) data!: PlatformAdminDto[];
}

export class InvitePlatformAdminDto {
  @ApiProperty({ example: 'ops-sam' })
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

  @ApiProperty({ enum: TIERS })
  @IsIn([...TIERS])
  tier!: PlatformTier;
}

export class ChangePlatformTierDto {
  @ApiProperty({ enum: TIERS })
  @IsIn([...TIERS])
  tier!: PlatformTier;
}

export class InvitedPlatformAdminDto {
  @ApiProperty({ type: PlatformAdminDto }) admin!: PlatformAdminDto;
  @ApiProperty({ type: AdminInviteLinkDto }) invite!: AdminInviteLinkDto;
}
