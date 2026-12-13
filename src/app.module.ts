import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { BranchAuditInterceptor } from './modules/audit-log/interceptors/branch-audit.interceptor';
import { FeaturesModule } from './modules/features/features.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { StorageQuotaModule } from './modules/storage-quota/storage-quota.module';
import { FeatureAccessGuard } from './modules/features/feature-access.guard';
import { ClinicalAccessModule } from './modules/clinical-access/clinical-access.module';
import { ClinicalAccessGuard } from './modules/clinical-access/clinical-access.guard';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { ClinicsModule } from './modules/clinics/clinics.module';
import { PractitionersModule } from './modules/practitioners/practitioners.module';
import { LocationsModule } from './modules/locations/locations.module';
import { PatientsModule } from './modules/patients/patients.module';
import { ReservationsModule } from './modules/reservations/reservations.module';
import { PublicModule } from './modules/public/public.module';
import { EncountersModule } from './modules/encounters/encounters.module';
import { BillingModule } from './modules/billing/billing.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SatusehatModule } from './modules/satusehat/satusehat.module';
import { MasterDataModule } from './modules/master-data/master-data.module';
import { SoapTemplatesModule } from './modules/soap-templates/soap-templates.module';
import { IcdModule } from './modules/icd/icd.module';
import { OwnerCodeModule } from './modules/owner-code/owner-code.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { DataRequestsModule } from './modules/data-requests/data-requests.module';
import { DataRetentionModule } from './modules/data-retention/data-retention.module';
import { SuperAdminToolsModule } from './modules/super-admin-tools/super-admin-tools.module';
import { ContentsModule } from './modules/contents/contents.module';
import { MetaAdsModule } from './modules/meta-ads/meta-ads.module';
import { TerminologyModule } from './modules/terminology/terminology.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { OperationalRecordsModule } from './modules/operational-records/operational-records.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { DoctorFeeModule } from './modules/doctor-fee/doctor-fee.module';
import { EncounterSoapNotesModule } from './modules/encounter-soap-notes/encounter-soap-notes.module';
import { PhysicalExaminationModule } from './modules/physical-examination/physical-examination.module';
import { ImmunizationsModule } from './modules/immunizations/immunizations.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { DiagnosticsModule } from './modules/diagnostics/diagnostics.module';
import { PrescriptionsModule } from './modules/prescriptions/prescriptions.module';
import { OdontogramModule } from './modules/odontogram/odontogram.module';
import { DentalExaminationModule } from './modules/dental-examination/dental-examination.module';
import { SupportingExamModule } from './modules/supporting-exam/supporting-exam.module';
import { TreatmentPlansModule } from './modules/treatment-plans/treatment-plans.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { GudangModule } from './modules/gudang/gudang.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { RecallsModule } from './modules/recalls/recalls.module';
import { ConsentsModule } from './modules/consents/consents.module';
import { MultiClinicModule } from './modules/multi-clinic/multi-clinic.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { ClinicalPhotosModule } from './modules/clinical-photos/clinical-photos.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { SubscriptionGuard } from './modules/subscriptions/guards/subscription.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            // Per signed-in user (or per IP when anonymous) per minute. Auth
            // and public endpoints set much lower limits with @Throttle.
            limit: parseInt(config.get<string>('THROTTLE_LIMIT', '300'), 10),
          },
        ],
        errorMessage:
          'Terlalu banyak permintaan. Silakan coba lagi sebentar lagi.',
      }),
    }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const nodeEnv = configService.get<string>('NODE_ENV', 'development');
        // Schema is managed by the explicit, idempotent migrations in
        // scripts/apply-security-schema.js — TypeORM's synchronize() must
        // never run against a shared database (staging/production/anywhere
        // else), only local development, because it can try to alter/drop
        // columns and indexes on its own and crash-loop or corrupt schema
        // drift when it conflicts with a foreign key (as it did on staging:
        // NODE_ENV there isn't the literal string 'production', so the old
        // `nodeEnv !== 'production'` default silently turned sync on).
        // DB_SYNCHRONIZE=true remains an explicit opt-in for any env.
        const synchronize =
          configService.get<string>(
            'DB_SYNCHRONIZE',
            nodeEnv === 'development' ? 'true' : 'false',
          ) === 'true';
        return {
          type: 'mysql',
          host: configService.get('DB_HOST', 'localhost'),
          port: parseInt(configService.get('DB_PORT', '3306')),
          username: configService.get('DB_USERNAME', 'root'),
          password: configService.getOrThrow('DB_PASSWORD'),
          database: configService.get('DB_DATABASE', 'dental_clinic'),
          entities: [__dirname + '/**/*.entity{.ts,.js}'],
          synchronize,
          charset: 'utf8mb4',
          timezone: '+07:00',
          extra: {
            dateStrings: ['DATE'],
          },
          logging: nodeEnv === 'development' ? ['error', 'warn'] : false,
        };
      },
      inject: [ConfigService],
    }),
    AuthModule,
    UsersModule,
    ClinicsModule,
    PractitionersModule,
    LocationsModule,
    PatientsModule,
    ReservationsModule,
    PublicModule,
    EncountersModule,
    BillingModule,
    ReportsModule,
    SatusehatModule,
    MasterDataModule,
    SoapTemplatesModule,
    IcdModule,
    OwnerCodeModule,
    ApiKeysModule,
    DataRequestsModule,
    DataRetentionModule,
    SuperAdminToolsModule,
    TerminologyModule,
    DashboardModule,
    OperationalRecordsModule,
    PayrollModule,
    DoctorFeeModule,
    EncounterSoapNotesModule,
    PhysicalExaminationModule,
    ImmunizationsModule,
    ReferralsModule,
    DiagnosticsModule,
    PrescriptionsModule,
    OdontogramModule,
    DentalExaminationModule,
    SupportingExamModule,
    TreatmentPlansModule,
    AuditLogModule,
    NotificationsModule,
    GudangModule,
    SubscriptionsModule,
    FeaturesModule,
    AttendanceModule,
    RecallsModule,
    ConsentsModule,
    MultiClinicModule,
    StorageQuotaModule,
    OnboardingModule,
    ClinicalPhotosModule,
    ContentsModule,
    MetaAdsModule,
    ClinicalAccessModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Rate limiting runs first, so rejected floods never reach the DB-backed
    // JWT validation. Per-user when signed in — see AppThrottlerGuard.
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    // Global JWT guard (can be overridden with @Public() decorator)
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Global subscription-expiry gate on every mutating request — see
    // SubscriptionGuard for the exemptions (SUPER_ADMIN, @SkipSubscriptionCheck routes).
    {
      provide: APP_GUARD,
      useExisting: SubscriptionGuard,
    },
    // Fitur yang dimatikan super admin (per klinik) / owner (per user)
    {
      provide: APP_GUARD,
      useExisting: FeatureAccessGuard,
    },
    // Dokter/perawat hanya membuka pasien yang pernah/sedang ditanganinya
    {
      provide: APP_GUARD,
      useExisting: ClinicalAccessGuard,
    },
    // Multi-Klinik Owner di mode Cabang aktif: setiap perubahan tercatat
    {
      provide: APP_INTERCEPTOR,
      useExisting: BranchAuditInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('{*splat}');
  }
}
