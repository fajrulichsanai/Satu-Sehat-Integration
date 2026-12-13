import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class MetaCallbackDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  code: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  state: string;
}

export class SelectAdAccountDto {
  @ApiProperty({ example: 'act_1234567890' })
  @IsString()
  @Matches(/^(act_)?\d{5,25}$/, { message: 'ID akun iklan tidak valid' })
  adAccountId: string;
}

export class MetaSyncDto {
  @ApiPropertyOptional({ default: 3, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

export class MarketingReportQueryDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  dateFrom: string;

  @ApiProperty({ example: '2026-12-31' })
  @IsDateString()
  dateTo: string;
}
