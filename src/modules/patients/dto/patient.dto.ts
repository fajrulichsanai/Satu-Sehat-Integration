import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { FAMILY_RELATIONSHIP_CODES } from '../family-history';
import type { FamilyRelationship } from '../family-history';
import {
  Gender,
  MaritalStatus,
  SyncStatus,
  BloodType,
  Rhesus,
  HubunganWali,
  SumberInformasi,
  PreferensiKontak,
  PreferensiJamKontak,
} from '../../../enums';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { IsValidNIK } from '../../../common/validators/nik.validator';

export class FamilyHistoryEntryDto {
  @ApiPropertyOptional({ description: 'Kunci baris yang sudah ada' })
  @IsOptional()
  @Matches(/^[a-z0-9]{6,12}$/)
  key?: string;

  @ApiProperty({ enum: FAMILY_RELATIONSHIP_CODES, example: 'FTH' })
  @IsIn(FAMILY_RELATIONSHIP_CODES)
  relationship: FamilyRelationship;

  @ApiProperty({ description: 'Kode ICD-10', example: 'I10' })
  @IsString()
  @MaxLength(10)
  code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class MedicationHistoryEntryDto {
  @ApiPropertyOptional({ description: 'Kunci baris yang sudah ada' })
  @IsOptional()
  @Matches(/^[a-z0-9]{6,12}$/)
  key?: string;

  @ApiPropertyOptional({
    description: 'Kode produk KFA (92…/93…); kosong = tidak dikirim',
    example: '93001819',
  })
  @IsOptional()
  @Matches(/^9[23]\d{6}$/)
  kfaCode?: string | null;

  @ApiProperty({ example: 'Amlodipine Besilate 5 mg Tablet' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ example: '1 tablet sekali sehari' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  dosage?: string | null;

  @ApiPropertyOptional({ description: 'Masih dikonsumsi', default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

function isMinor(dateOfBirth?: string): boolean {
  if (!dateOfBirth) return false;
  const birth = new Date(dateOfBirth);
  if (Number.isNaN(birth.getTime())) return false;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const monthDiff = now.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate()))
    age--;
  return age < 17;
}

export class CreatePatientDto {
  @ApiProperty({ example: 'Budi Santoso' })
  @IsNotEmpty()
  @MaxLength(100)
  name: string | undefined;

  @ApiPropertyOptional({
    example: '3171234567890001',
    description: 'Required unless isNewborn',
  })
  @IsOptional()
  @IsValidNIK()
  nik?: string;

  @ApiPropertyOptional({ example: '1990-05-20' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiProperty({ enum: Gender })
  @IsEnum(Gender)
  @IsNotEmpty()
  gender: Gender | undefined;

  @ApiPropertyOptional({ example: 'Jl. Merdeka No. 1, Jakarta' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: 'Sukasari' })
  @IsOptional()
  @MaxLength(100)
  kelurahan?: string;

  @ApiPropertyOptional({ example: 'Cibeunying' })
  @IsOptional()
  @MaxLength(100)
  kecamatan?: string;

  @ApiPropertyOptional({ example: 'Jakarta' })
  @IsOptional()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ example: 'DKI Jakarta' })
  @IsOptional()
  @MaxLength(100)
  province?: string;

  @ApiPropertyOptional({ example: '12345' })
  @IsOptional()
  @MaxLength(10)
  postalCode?: string;

  @ApiPropertyOptional({ example: '08123456789' })
  @IsOptional()
  @MaxLength(20)
  phone?: string;

  @ApiPropertyOptional({ example: 'budi@email.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'Karyawan Swasta' })
  @IsOptional()
  @MaxLength(100)
  pekerjaan?: string;

  @ApiPropertyOptional({ enum: MaritalStatus })
  @IsOptional()
  @IsEnum(MaritalStatus)
  maritalStatus?: MaritalStatus;

  @ApiPropertyOptional({
    example: false,
    description: 'Set true for newborn without NIK',
  })
  @IsOptional()
  isNewborn?: boolean;

  @ApiPropertyOptional({
    example: 'Siti Rahayu',
    description: 'NIK Ibu (for newborn)',
  })
  @IsOptional()
  @IsValidNIK()
  nikIbu?: string;

  // Data Wali (wajib jika usia < 17 tahun)
  @ApiPropertyOptional({ example: 'Siti Rahayu' })
  @ValidateIf((dto: CreatePatientDto) => isMinor(dto.dateOfBirth))
  @IsNotEmpty({
    message: 'Nama wali wajib diisi untuk pasien di bawah 17 tahun',
  })
  @MaxLength(100)
  namaWali?: string;

  @ApiPropertyOptional({ enum: HubunganWali })
  @ValidateIf((dto: CreatePatientDto) => isMinor(dto.dateOfBirth))
  @IsNotEmpty({
    message: 'Hubungan wali wajib diisi untuk pasien di bawah 17 tahun',
  })
  @IsEnum(HubunganWali)
  hubunganWali?: HubunganWali;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  birthOrder?: number;

  // Akuisisi & Marketing
  @ApiPropertyOptional({ enum: SumberInformasi })
  @IsOptional()
  @IsEnum(SumberInformasi)
  sumberInformasi?: SumberInformasi;

  @ApiPropertyOptional({ example: 'Direkomendasikan dokter lain' })
  @ValidateIf(
    (dto: CreatePatientDto) => dto.sumberInformasi === SumberInformasi.LAINNYA,
  )
  @IsNotEmpty({
    message: 'Detail sumber wajib diisi jika sumber informasi "Lainnya"',
  })
  @MaxLength(200)
  detailSumber?: string;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsInt()
  referrerPatientId?: number;

  @ApiPropertyOptional({
    example: '120255155564820721',
    nullable: true,
    description:
      'ID iklan Meta yang dilihat pasien (dari GET patients/meta-ad-options). Hanya dipakai bila sumberInformasi = iklan_meta; null = hapus pilihan.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{5,25}$/, { message: 'ID iklan Meta tidak valid' })
  metaAdId?: string | null;

  // Riwayat Medis Singkat
  @ApiPropertyOptional({ enum: BloodType })
  @IsOptional()
  @IsEnum(BloodType)
  golonganDarah?: BloodType;

  @ApiPropertyOptional({ enum: Rhesus })
  @IsOptional()
  @IsEnum(Rhesus)
  rhesus?: Rhesus;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  punyaAlergi?: boolean;

  @ApiPropertyOptional({ example: 'Alergi penisilin' })
  @ValidateIf((dto: CreatePatientDto) => dto.punyaAlergi === true)
  @IsNotEmpty({
    message: 'Catatan alergi wajib diisi jika pasien memiliki alergi',
  })
  @IsString()
  catatanAlergi?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  riwayatHipertensi?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  riwayatDiabetes?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  riwayatParuParu?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  riwayatSyaraf?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  riwayatSistemikLainnya?: boolean;

  @ApiPropertyOptional({ example: 'Asam urat' })
  @IsOptional()
  @IsString()
  catatanSistemikLainnya?: string;

  @ApiPropertyOptional({
    type: [FamilyHistoryEntryDto],
    description: 'Riwayat penyakit keluarga (ganti seluruh daftar)',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FamilyHistoryEntryDto)
  riwayatKeluarga?: FamilyHistoryEntryDto[];

  @ApiPropertyOptional({
    type: [MedicationHistoryEntryDto],
    description: 'Riwayat obat yang dikonsumsi (ganti seluruh daftar)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => MedicationHistoryEntryDto)
  riwayatObat?: MedicationHistoryEntryDto[];

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  alergiObat?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  alergiMakanan?: boolean;

  // Preferensi
  @ApiPropertyOptional({ enum: PreferensiKontak })
  @IsOptional()
  @IsEnum(PreferensiKontak)
  preferensiKontak?: PreferensiKontak;

  @ApiPropertyOptional({ enum: PreferensiJamKontak })
  @IsOptional()
  @IsEnum(PreferensiJamKontak)
  preferensiJamKontak?: PreferensiJamKontak;

  @ApiPropertyOptional({ example: 'Hubungi setelah jam 17.00' })
  @IsOptional()
  @IsString()
  catatanPreferensi?: string;

  // Persetujuan
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  consentMarketing?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  consentTanggal?: string;

  @ApiPropertyOptional({ example: '1.0' })
  @IsOptional()
  @MaxLength(20)
  consentVersion?: string;
}

export class UpdatePatientDto extends PartialType(CreatePatientDto) {}

export enum PatientCategory {
  BAYI = 'bayi',
  UMUM = 'umum',
}

export class PatientQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Search by name, NIK, or No. RM' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({
    enum: PatientCategory,
    description:
      'bayi = belum punya NIK sendiri (terdaftar via NIK ibu); umum = selain bayi',
  })
  @IsOptional()
  @IsEnum(PatientCategory)
  kategori?: PatientCategory;
}

export class BirthdayQueryDto {
  @ApiPropertyOptional({ enum: ['today', 'week', 'month'], default: 'month' })
  @IsOptional()
  @IsIn(['today', 'week', 'month'])
  range?: 'today' | 'week' | 'month' = 'month';

  @ApiPropertyOptional({ description: 'Bulan 1-12 (untuk range=month)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;
}

export class MetaAdOptionsQueryDto {
  @ApiPropertyOptional({
    description:
      'ID iklan yang sudah tersimpan di data pasien — tetap ditampilkan walau sudah lama tidak tampil',
  })
  @IsOptional()
  @Matches(/^\d{5,25}$/, { message: 'ID iklan Meta tidak valid' })
  include?: string;
}

export class PatientStatsQueryDto {
  @ApiPropertyOptional({ description: 'Search by name, NIK, or No. RM' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class PatientResponseDto {
  @ApiProperty() id: number | undefined;
  @ApiProperty() noRm: string | undefined;
  @ApiProperty() clinicId: number | undefined;
  @ApiPropertyOptional() nik?: string;
  @ApiProperty() name: string | undefined;
  @ApiPropertyOptional() dateOfBirth?: Date;
  @ApiProperty({ enum: Gender }) gender: Gender | undefined;
  @ApiPropertyOptional() phone?: string;
  @ApiPropertyOptional() email?: string;
  @ApiPropertyOptional() address?: string;
  @ApiPropertyOptional() kelurahan?: string;
  @ApiPropertyOptional() kecamatan?: string;
  @ApiPropertyOptional() city?: string;
  @ApiPropertyOptional() province?: string;
  @ApiPropertyOptional({ enum: MaritalStatus }) maritalStatus?: MaritalStatus;
  @ApiPropertyOptional() satusehatPatientId?: string;
  @ApiProperty({ enum: SyncStatus }) syncStatus: SyncStatus | undefined;
  @ApiProperty() createdAt: Date | undefined;
  @ApiProperty() updatedAt: Date | undefined;
}

/**
 * Cari pasien di SATUSEHAT (Master Patient Index). Salah satu:
 * NIK · nama + tanggal lahir + jenis kelamin · NIK ibu (bayi baru lahir) · ID SATUSEHAT.
 */
export class SearchSatusehatPatientDto {
  @ApiPropertyOptional({ example: '9271060312000001' })
  @IsOptional()
  @Matches(/^\d{16}$/, { message: 'NIK harus 16 digit angka' })
  nik?: string;

  @ApiPropertyOptional({ example: 'Ardianto Putra' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: '1992-01-09' })
  @IsOptional()
  @IsDateString()
  birthDate?: string;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({ description: 'NIK ibu — pencarian bayi baru lahir' })
  @IsOptional()
  @Matches(/^\d{16}$/, { message: 'NIK ibu harus 16 digit angka' })
  nikIbu?: string;

  @ApiPropertyOptional({ example: 'P02478375538' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{3,64}$/, { message: 'ID SATUSEHAT tidak valid' })
  ihsId?: string;
}

/** Riwayat kunjungan/transaksi satu pasien: filter bulan + pagination. */
export class PatientHistoryQueryDto {
  @ApiPropertyOptional({
    description: 'Bulan (YYYY-MM). Kosong = semua bulan.',
    example: '2026-10',
  })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'month harus berformat YYYY-MM, mis. 2026-10',
  })
  month?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;
}
