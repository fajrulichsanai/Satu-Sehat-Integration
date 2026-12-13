import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ClinicContextGuard } from '../auth/guards/clinic-context.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ClinicId } from '../auth/decorators/clinic-id.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '../../enums';
import { RequireFeature } from '../features/require-feature.decorator';
import { MetaAdsConnectionService } from './meta-ads-connection.service';
import { MetaAdsSyncService } from './meta-ads-sync.service';
import { MetaAdsReportService } from './meta-ads-report.service';
import {
  MarketingReportQueryDto,
  MetaCallbackDto,
  MetaSyncDto,
  SelectAdAccountDto,
} from './dto/meta-ads.dto';

/** Pengaturan → Integrasi → Meta Ads (owner klinik). */
@ApiTags('integrations')
@ApiBearerAuth('JWT-auth')
@UseGuards(ClinicContextGuard, RolesGuard)
@Roles(UserRole.OWNER)
@RequireFeature('meta-ads')
@Controller('integrations/meta')
export class MetaAdsIntegrationController {
  constructor(
    private readonly connections: MetaAdsConnectionService,
    private readonly sync: MetaAdsSyncService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Status koneksi Meta Ads klinik' })
  async status(@ClinicId() clinicId: number) {
    return { success: true, data: await this.connections.status(clinicId) };
  }

  @Get('auth-url')
  @ApiOperation({ summary: 'URL login Facebook untuk menghubungkan Meta Ads' })
  authUrl(@ClinicId() clinicId: number, @CurrentUser() user: any) {
    return {
      success: true,
      data: this.connections.authUrl(clinicId, user.userId),
    };
  }

  @Post('callback')
  @ApiOperation({ summary: 'Selesaikan login Facebook (tukar code → token)' })
  async callback(
    @ClinicId() clinicId: number,
    @CurrentUser() user: any,
    @Body() dto: MetaCallbackDto,
  ) {
    const data = await this.connections.handleCallback(
      clinicId,
      user.userId,
      dto.code,
      dto.state,
    );
    if (data.connected) this.sync.syncInBackground(clinicId);
    return { success: true, data };
  }

  @Get('ad-accounts')
  @ApiOperation({ summary: 'Daftar akun iklan yang bisa diakses' })
  async adAccounts(@ClinicId() clinicId: number) {
    return {
      success: true,
      data: await this.connections.listAdAccounts(clinicId),
    };
  }

  @Put('ad-account')
  @ApiOperation({ summary: 'Pilih akun iklan klinik' })
  async selectAdAccount(
    @ClinicId() clinicId: number,
    @Body() dto: SelectAdAccountDto,
  ) {
    const { status } = await this.connections.selectAdAccount(
      clinicId,
      dto.adAccountId,
    );
    this.sync.syncInBackground(clinicId);
    return { success: true, data: status };
  }

  @Post('sync')
  @ApiOperation({ summary: 'Sinkron data iklan sekarang (default 3 hari)' })
  async syncNow(@ClinicId() clinicId: number, @Body() dto: MetaSyncDto) {
    return {
      success: true,
      data: await this.sync.syncClinic(clinicId, dto.days ?? 3),
    };
  }

  @Delete()
  @ApiOperation({ summary: 'Putuskan koneksi Meta Ads' })
  async disconnect(@ClinicId() clinicId: number) {
    return { success: true, data: await this.connections.disconnect(clinicId) };
  }
}

/** Halaman "Meta Ads Optimized" (owner klinik). */
@ApiTags('reports')
@ApiBearerAuth('JWT-auth')
@UseGuards(ClinicContextGuard, RolesGuard)
@Roles(UserRole.OWNER)
@RequireFeature('meta-ads')
@Controller('reports/marketing')
export class MarketingReportController {
  constructor(private readonly report: MetaAdsReportService) {}

  @Get()
  @ApiOperation({ summary: 'Laporan iklan Meta vs pasien & omzet (agregat)' })
  async get(
    @ClinicId() clinicId: number,
    @Query() query: MarketingReportQueryDto,
  ) {
    return {
      success: true,
      data: await this.report.getReport(clinicId, query.dateFrom, query.dateTo),
    };
  }
}
