import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SiteSettingsDto {
  @ApiProperty() name!: string;
  @ApiProperty() nicheLabel!: string;
  @ApiProperty({ description: 'Read-only here; only a platform operator can change it.' })
  domain!: string;
}

/**
 * Name and niche label ONLY. `domain` is deliberately not a property, so with
 * `forbidNonWhitelisted` sending it is a 400 rather than being ignored.
 */
export class UpdateSiteSettingsDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  nicheLabel?: string;
}
