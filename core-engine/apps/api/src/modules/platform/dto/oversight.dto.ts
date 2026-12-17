import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { OversightStatusFilter } from '@core/article';

const STATUSES = ['draft', 'published', 'deleted'] as const;

export class OversightListQuery {
  @ApiPropertyOptional({
    enum: STATUSES,
    description: 'Omitted = every article including soft-deleted. "deleted" = soft-deleted only.',
  })
  @IsOptional()
  @IsIn([...STATUSES])
  status?: OversightStatusFilter;

  @ApiPropertyOptional({ description: 'Case-insensitive match on the title.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 25;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;
}

export class OversightArticleDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['draft', 'published'] }) status!: 'draft' | 'published';
  @ApiProperty() authorId!: string;
  @ApiProperty() authorName!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) authorUsername!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) categoryName!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601 UTC.' })
  publishedAt!: string | null;
  @ApiProperty({ description: 'ISO 8601 UTC.' }) updatedAt!: string;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601 UTC.' })
  deletedAt!: string | null;
  @ApiProperty({ description: 'True when soft-deleted (deletedAt is set).' }) deleted!: boolean;
}

export class OversightArticleListDto {
  @ApiProperty({ type: [OversightArticleDto] }) data!: OversightArticleDto[];
  @ApiProperty({ description: 'Matching rows across all pages.' }) total!: number;
}

export class OversightArticleDetailDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['draft', 'published'] }) status!: 'draft' | 'published';
  @ApiPropertyOptional({ nullable: true, type: String }) excerpt!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) coverImage!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601 UTC.' })
  publishedAt!: string | null;
  @ApiProperty({ description: 'ISO 8601 UTC.' }) updatedAt!: string;
  @ApiProperty() authorId!: string;
  @ApiProperty() authorName!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) categoryId!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) categoryName!: string | null;
  @ApiProperty({ description: 'TipTap block JSON.', type: 'object', additionalProperties: true })
  content!: unknown;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601 UTC.' })
  deletedAt!: string | null;
  @ApiProperty() deleted!: boolean;
  @ApiPropertyOptional({ nullable: true, type: String })
  deletedByPlatformAdminId!: string | null;
}
