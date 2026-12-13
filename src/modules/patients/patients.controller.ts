import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PatientsService } from './patients.service';
import { MetaAdsCatalogService } from '../meta-ads/meta-ads-catalog.service';
import { RequireFeature } from '../features/require-feature.decorator';
import {
  BirthdayQueryDto,
  CreatePatientDto,
  MetaAdOptionsQueryDto,
  PatientHistoryQueryDto,
  PatientQueryDto,
  PatientStatsQueryDto,
  SearchSatusehatPatientDto,
  UpdatePatientDto,
} from './dto/patient.dto';
import { ClinicContextGuard } from '../auth/guards/clinic-context.guard';
import { ClinicId } from '../auth/decorators/clinic-id.decorator';
import { IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Audit } from '../audit-log/decorators/audit.decorator';
import { AuditInterceptor } from '../audit-log/interceptors/audit.interceptor';
import { AuditActionType } from '../audit-log/entities/audit-log.entity';
import { Notify } from '../notifications/decorators/notify.decorator';
import { NotificationInterceptor } from '../notifications/interceptors/notification.interceptor';
import { NotificationType } from '../notifications/entities/notification.entity';

@ApiTags('patients')
@ApiBearerAuth('JWT-auth')
@UseGuards(ClinicContextGuard)
@UseInterceptors(AuditInterceptor, NotificationInterceptor)
@Controller('patients')
export class PatientsController {
  constructor(
    private readonly patientsService: PatientsService,
    private readonly metaAdsCatalog: MetaAdsCatalogService,
  ) {}

  @Audit('Patient', AuditActionType.VIEW)
  @Get()
  @ApiOperation({ summary: 'List patients with pagination and search' })
  async findAll(
    @ClinicId() clinicId: number,
    @Query() query: PatientQueryDto,
    @Req() req: { user?: { userId: number; role: string } },
  ) {
    const result = await this.patientsService.findAll(
      clinicId,
      query,
      req.user,
    );
    return { success: true, ...result };
  }

  @Post()
  @Audit('Patient', AuditActionType.CREATE, { labelField: 'name' })
  @Notify(NotificationType.PATIENT_NEW, 'Pasien baru terdaftar', {
    labelField: 'name',
  })
  @ApiOperation({ summary: 'Register new patient' })
  async create(@ClinicId() clinicId: number, @Body() dto: CreatePatientDto) {
    const patient = await this.patientsService.create(clinicId, dto);
    return {
      success: true,
      message: 'Pasien berhasil didaftarkan',
      data: patient,
    };
  }

  @Get('stats')
  @ApiOperation({ summary: 'Patient counts (total, male, female, baby)' })
  async stats(
    @ClinicId() clinicId: number,
    @Query() query: PatientStatsQueryDto,
    @Req() req: { user?: { userId: number; role: string } },
  ) {
    const data = await this.patientsService.getStats(
      clinicId,
      query.search,
      req.user,
    );
    return { success: true, data };
  }

  @Get('search-satusehat')
  @RequireFeature('satusehat')
  @ApiOperation({ summary: 'Search patient by NIK via SATUSEHAT API' })
  async searchSatusehat(
    @Query('nik') nik: string,
    @ClinicId() clinicId: number,
  ) {
    const data = await this.patientsService.searchSatusehat(nik, clinicId);
    return { success: true, data };
  }

  @Post('search-satusehat')
  @RequireFeature('satusehat')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Cari pasien di SATUSEHAT: NIK, nama + tgl lahir + JK, NIK ibu (bayi), atau ID SATUSEHAT',
  })
  async searchSatusehatPatients(
    @Body() dto: SearchSatusehatPatientDto,
    @ClinicId() clinicId: number,
  ) {
    return {
      success: true,
      data: await this.patientsService.searchSatusehatPatients(dto, clinicId),
    };
  }

  @Get('birthdays')
  @RequireFeature('ulang-tahun')
  @ApiOperation({ summary: 'Pasien berulang tahun (promo ulang tahun)' })
  async birthdays(
    @ClinicId() clinicId: number,
    @Query() query: BirthdayQueryDto,
  ) {
    const data = await this.patientsService.getBirthdays(
      clinicId,
      query.range,
      query.month,
    );
    return { success: true, data };
  }

  @Get('referral-summary')
  @ApiOperation({ summary: 'Get referral summary (by source and by referrer)' })
  async getReferralSummary(@ClinicId() clinicId: number) {
    const data = await this.patientsService.getReferralSummary(clinicId);
    return { success: true, data };
  }

  @Get('meta-ad-options')
  @ApiOperation({
    summary:
      'Pilihan iklan Meta (nama, kampanye, gambar) untuk "lihat iklan yang mana" di form pasien',
  })
  async metaAdOptions(
    @ClinicId() clinicId: number,
    @Query() query: MetaAdOptionsQueryDto,
  ) {
    const data = await this.metaAdsCatalog.options(clinicId, query.include);
    return { success: true, data };
  }

  @Audit('Patient', AuditActionType.VIEW, { labelField: 'name' })
  @Get(':id')
  @ApiOperation({ summary: 'Get patient detail' })
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
  ) {
    const patient = await this.patientsService.findOne(id, clinicId);
    return { success: true, data: patient };
  }

  @Put(':id')
  @Audit('Patient', AuditActionType.UPDATE, { labelField: 'name' })
  @ApiOperation({ summary: 'Update patient demographics' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
    @Body() dto: UpdatePatientDto,
    @Req() req: any,
  ) {
    req.auditBefore = await this.patientsService.findOne(id, clinicId);
    const patient = await this.patientsService.update(id, clinicId, dto);
    return {
      success: true,
      message: 'Data pasien berhasil diperbarui',
      data: patient,
    };
  }

  @Audit('Patient', AuditActionType.VIEW)
  @Get(':id/encounters')
  @ApiOperation({ summary: 'Get patient encounter history' })
  async findEncounters(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
  ) {
    const encounters = await this.patientsService.findEncounters(id, clinicId);
    return { success: true, data: encounters };
  }

  @Audit('Patient', AuditActionType.VIEW)
  @Get(':id/encounter-history')
  @ApiOperation({
    summary:
      'Riwayat kunjungan pasien per bulan + pagination (plus daftar bulan & tanggal datang)',
  })
  async findEncounterHistory(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
    @Query() query: PatientHistoryQueryDto,
  ) {
    const data = await this.patientsService.findEncounterHistory(
      id,
      clinicId,
      query,
    );
    return { success: true, data };
  }

  @Audit('Patient', AuditActionType.VIEW)
  @Get(':id/billing-history')
  @ApiOperation({
    summary:
      'Riwayat transaksi/invoice pasien per bulan + pagination (plus daftar bulan & tanggal)',
  })
  async findBillingHistory(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
    @Query() query: PatientHistoryQueryDto,
  ) {
    const data = await this.patientsService.findBillingHistory(
      id,
      clinicId,
      query,
    );
    return { success: true, data };
  }

  @Audit('Patient', AuditActionType.VIEW)
  @Get(':id/treatment-plans')
  @ApiOperation({ summary: 'Get patient treatment plan progress' })
  async findTreatmentPlans(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
  ) {
    const data = await this.patientsService.findTreatmentPlans(id, clinicId);
    return { success: true, data };
  }

  @Audit('MedicalRecord', AuditActionType.VIEW)
  @Get(':id/medical-record')
  @ApiOperation({
    summary: 'Get patient medical record (CPPT + vitals per encounter)',
  })
  async getMedicalRecord(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
  ) {
    const data = await this.patientsService.getMedicalRecord(id, clinicId);
    return { success: true, data };
  }

  @Audit('Patient', AuditActionType.VIEW)
  @Get(':id/timeline')
  @ApiOperation({
    summary:
      'Get patient activity timeline (kunjungan, billing, foto, treatment plan, recall)',
  })
  async getTimeline(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
  ) {
    const data = await this.patientsService.getTimeline(id, clinicId);
    return { success: true, data };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @Audit('Patient', AuditActionType.DELETE)
  @ApiOperation({ summary: 'Delete a patient' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @ClinicId() clinicId: number,
    @Req() req: any,
  ) {
    const existing = await this.patientsService.findOne(id, clinicId);
    req.auditBefore = existing;
    req.auditEntityLabel = existing?.name;
    await this.patientsService.remove(id, clinicId);
    return { success: true, message: 'Pasien berhasil dihapus' };
  }
}
