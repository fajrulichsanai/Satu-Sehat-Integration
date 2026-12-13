import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { ApiKeyGuard } from './api-key.guard';
import { PublicApiService } from './public-api.service';
import { ContentsService } from '../contents/contents.service';
import { MetaAdsReportService } from '../meta-ads/meta-ads-report.service';
import { MarketingReportQueryDto } from '../meta-ads/dto/meta-ads.dto';
import { ApiKeyType } from './entities/api-key.entity';
import {
  ApiCreateReservationDto,
  ApiLookupReservationDto,
  ApiSlotsQueryDto,
} from './dto/api-key.dto';

type ApiRequest = Request & {
  apiClinicId: number;
  apiKey: { id: number; type?: ApiKeyType };
};

// req.host honours X-Forwarded-Host from a trusted proxy (TRUST_PROXY), e.g.
// the frontend's /v1 passthrough — so file URLs point at the public host.
const fileBase = (req: Request) => `${req.protocol}://${req.host}`;

/**
 * Public API for clinic websites and partner systems, authenticated by the
 * clinic's API key (see Pengaturan → API). Limits come from the clinic's
 * plan and are enforced per key by ApiKeyGuard — so the IP-based global
 * throttler is skipped here.
 */
@ApiTags('public-api')
@ApiHeader({ name: 'X-Api-Key', required: true })
@Public()
@SkipThrottle()
@UseGuards(ApiKeyGuard)
@Controller('v1')
export class PublicApiController {
  constructor(
    private readonly publicApiService: PublicApiService,
    private readonly contentsService: ContentsService,
    private readonly marketingReport: MetaAdsReportService,
  ) {}

  @Get('marketing/summary')
  @ApiOperation({
    summary:
      'Ringkasan iklan Meta vs pasien & omzet (agregat, tanpa data pribadi). Hanya API key tipe secret.',
  })
  async marketingSummary(
    @Req() req: ApiRequest,
    @Query() query: MarketingReportQueryDto,
  ) {
    if (req.apiKey?.type !== ApiKeyType.SECRET) {
      throw new ForbiddenException(
        'Endpoint ini hanya untuk API key tipe secret (server-to-server).',
      );
    }
    return {
      success: true,
      data: await this.marketingReport.getReport(
        req.apiClinicId,
        query.dateFrom,
        query.dateTo,
      ),
    };
  }

  @Get('clinic')
  @ApiOperation({ summary: 'Clinic profile and operational hours' })
  async clinic(@Req() req: ApiRequest) {
    return {
      success: true,
      data: await this.publicApiService.clinic(req.apiClinicId, fileBase(req)),
    };
  }

  @Get('practitioners')
  @ApiOperation({
    summary: 'Active doctors: name, specialization, photo, practice hours',
  })
  async practitioners(@Req() req: ApiRequest) {
    return {
      success: true,
      data: await this.publicApiService.practitioners(
        req.apiClinicId,
        fileBase(req),
      ),
    };
  }

  @Get('contents')
  @ApiOperation({
    summary: 'Published content (before–after stories) with image URLs',
  })
  async contents(@Req() req: ApiRequest) {
    return {
      success: true,
      data: await this.contentsService.listPublished(
        req.apiClinicId,
        fileBase(req),
      ),
    };
  }

  @Get('services')
  @ApiOperation({ summary: 'Active services and prices' })
  async services(@Req() req: ApiRequest) {
    return {
      success: true,
      data: await this.publicApiService.services(req.apiClinicId),
    };
  }

  @Get('slots')
  @ApiOperation({
    summary: 'Free reservation slots for a date (optionally per doctor)',
  })
  async slots(@Req() req: ApiRequest, @Query() query: ApiSlotsQueryDto) {
    return {
      success: true,
      data: await this.publicApiService.slots(
        req.apiClinicId,
        query.date,
        query.practitionerId,
      ),
    };
  }

  @Post('reservations')
  @ApiOperation({
    summary: 'Create a reservation (status pending until the clinic confirms)',
  })
  async createReservation(
    @Req() req: ApiRequest,
    @Body() dto: ApiCreateReservationDto,
  ) {
    return {
      success: true,
      data: await this.publicApiService.createReservation(req.apiClinicId, dto),
    };
  }

  @Post('reservations/lookup')
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Find a patient's upcoming reservations by phone number + name (no token needed)",
  })
  async lookupReservations(
    @Req() req: ApiRequest,
    @Body() dto: ApiLookupReservationDto,
  ) {
    return {
      success: true,
      data: await this.publicApiService.lookupReservations(
        req.apiClinicId,
        req.apiKey.id,
        dto,
      ),
    };
  }

  @Get('reservations/:token')
  @ApiOperation({ summary: 'Reservation status by token' })
  async reservationStatus(
    @Req() req: ApiRequest,
    @Param('token') token: string,
  ) {
    return {
      success: true,
      data: await this.publicApiService.reservationStatus(
        req.apiClinicId,
        token,
      ),
    };
  }

  @Post('reservations/:token/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a pending/confirmed reservation by token' })
  async cancelReservation(
    @Req() req: ApiRequest,
    @Param('token') token: string,
  ) {
    return {
      success: true,
      data: await this.publicApiService.cancelReservation(
        req.apiClinicId,
        token,
      ),
    };
  }
}
