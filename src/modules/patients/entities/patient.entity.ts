import type { MedicationHistoryEntry } from '../medication-history';
import type { FamilyHistoryEntry } from '../family-history';
import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import { nikColumnTransformer } from '../../../common/utils/nik-crypto.util';
import {
  Gender,
  SyncStatus,
  MaritalStatus,
  BloodType,
  Rhesus,
  HubunganWali,
  SumberInformasi,
  PreferensiKontak,
  PreferensiJamKontak,
} from '../../../enums';
import { Clinic } from '../../clinics/entities/clinic.entity';

@Entity('patients')
@Index(['noRm', 'clinicId'], { unique: true })
@Index(['nikHash', 'clinicId'], { unique: true })
export class Patient extends BaseEntity {
  @Column({ name: 'clinic_id' })
  clinicId: number;

  @Column({ name: 'no_rm', length: 20 })
  noRm: string;

  // Encrypted at rest (see nik-crypto.util) — never queried directly by
  // value. Widened to fit ciphertext (iv:hex), which is longer than the
  // plaintext 16-digit NIK.
  @Column({ length: 255, nullable: true, transformer: nikColumnTransformer })
  nik: string;

  // Deterministic HMAC of `nik`, maintained by PatientsService alongside
  // every write to `nik`. This — not `nik` — is what search and duplicate
  // checks query against, since the encrypted column can't support equality
  // lookups.
  @Column({ name: 'nik_hash', type: 'varchar', length: 64, nullable: true })
  nikHash: string | null;

  @Column({
    name: 'nik_ibu',
    length: 255,
    nullable: true,
    transformer: nikColumnTransformer,
  })
  nikIbu: string;

  @Column({ name: 'nama_wali', length: 100, nullable: true })
  namaWali: string;

  @Column({
    name: 'hubungan_wali',
    type: 'enum',
    enum: HubunganWali,
    nullable: true,
  })
  hubunganWali: HubunganWali;

  @Column({ length: 100 })
  name: string;

  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate: Date;

  @Column({ name: 'birth_order', nullable: true })
  birthOrder: number;

  @Column({
    type: 'enum',
    enum: Gender,
    nullable: true,
  })
  gender: Gender;

  @Column({ length: 20, nullable: true })
  phone: string;

  @Column({ length: 100, nullable: true })
  email: string;

  @Column({ length: 100, nullable: true })
  pekerjaan: string;

  @Column('text', { nullable: true })
  address: string;

  @Column({ length: 100, nullable: true })
  kelurahan: string;

  @Column({ length: 100, nullable: true })
  kecamatan: string;

  @Column({ length: 100, nullable: true })
  city: string;

  @Column({ length: 100, nullable: true })
  province: string;

  @Column({ name: 'postal_code', length: 10, nullable: true })
  postalCode: string;

  @Column({
    name: 'marital_status',
    type: 'enum',
    enum: MaritalStatus,
    nullable: true,
  })
  maritalStatus: MaritalStatus;

  @Column({ name: 'satusehat_patient_id', length: 100, nullable: true })
  satusehatPatientId: string;

  @Column({
    name: 'sync_status',
    type: 'enum',
    enum: SyncStatus,
    default: SyncStatus.PENDING,
  })
  syncStatus: SyncStatus;

  @Column('text', { name: 'sync_error', nullable: true })
  syncError: string;

  @Column({ name: 'last_sync_at', nullable: true })
  lastSyncAt: Date;

  // Akuisisi & Marketing
  @Column({
    name: 'sumber_informasi',
    type: 'enum',
    enum: SumberInformasi,
    nullable: true,
  })
  sumberInformasi: SumberInformasi;

  @Column({ name: 'detail_sumber', length: 200, nullable: true })
  detailSumber: string;

  @Column({ name: 'referrer_patient_id', nullable: true })
  referrerPatientId: number;

  /** Iklan Meta yang dilihat pasien (hanya bila sumber = iklan_meta). */
  @Column({ name: 'meta_ad_id', type: 'varchar', length: 40, nullable: true })
  metaAdId: string | null;

  @Column({
    name: 'meta_campaign_id',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  metaCampaignId: string | null;

  // Riwayat Medis Singkat
  @Column({
    name: 'golongan_darah',
    type: 'enum',
    enum: BloodType,
    nullable: true,
  })
  golonganDarah: BloodType;

  @Column({
    type: 'enum',
    enum: Rhesus,
    nullable: true,
  })
  rhesus: Rhesus;

  @Column({ name: 'punya_alergi', default: false })
  punyaAlergi: boolean;

  @Column('text', { name: 'catatan_alergi', nullable: true })
  catatanAlergi: string;

  @Column({ name: 'riwayat_hipertensi', default: false })
  riwayatHipertensi: boolean;

  @Column({ name: 'riwayat_diabetes', default: false })
  riwayatDiabetes: boolean;

  @Column({ name: 'riwayat_paru_paru', default: false })
  riwayatParuParu: boolean;

  @Column({ name: 'riwayat_syaraf', default: false })
  riwayatSyaraf: boolean;

  @Column({ name: 'riwayat_sistemik_lainnya', default: false })
  riwayatSistemikLainnya: boolean;

  @Column('text', { name: 'catatan_sistemik_lainnya', nullable: true })
  catatanSistemikLainnya: string;

  /** Riwayat penyakit keluarga (FamilyMemberHistory) */
  @Column({ name: 'riwayat_keluarga', type: 'json', nullable: true })
  riwayatKeluarga: FamilyHistoryEntry[] | null;

  /** Riwayat obat yang dikonsumsi (MedicationStatement) */
  @Column({ name: 'riwayat_obat', type: 'json', nullable: true })
  riwayatObat: MedicationHistoryEntry[] | null;

  @Column({ name: 'alergi_obat', default: false })
  alergiObat: boolean;

  @Column({ name: 'alergi_makanan', default: false })
  alergiMakanan: boolean;

  // Preferensi
  @Column({
    name: 'preferensi_kontak',
    type: 'enum',
    enum: PreferensiKontak,
    nullable: true,
  })
  preferensiKontak: PreferensiKontak;

  @Column({
    name: 'preferensi_jam_kontak',
    type: 'enum',
    enum: PreferensiJamKontak,
    nullable: true,
  })
  preferensiJamKontak: PreferensiJamKontak;

  @Column('text', { name: 'catatan_preferensi', nullable: true })
  catatanPreferensi: string;

  // Persetujuan
  @Column({ name: 'consent_marketing', default: false })
  consentMarketing: boolean;

  @Column({ name: 'consent_tanggal', nullable: true })
  consentTanggal: Date;

  @Column({ name: 'consent_version', length: 20, nullable: true })
  consentVersion: string;

  // Izin pakai foto klinis pasien ini sebagai konten promosi — null = belum
  // diputuskan, beda dari consentMarketing di atas (persetujuan umum data).
  @Column({ name: 'photo_consent_marketing', type: 'boolean', nullable: true })
  photoConsentMarketing: boolean | null;

  @Column({
    name: 'photo_consent_updated_at',
    type: 'datetime',
    nullable: true,
  })
  photoConsentUpdatedAt: Date | null;

  @Column({ name: 'photo_consent_updated_by', type: 'int', nullable: true })
  photoConsentUpdatedBy: number | null;

  // Relations
  @ManyToOne(() => Clinic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clinic_id' })
  clinic: Clinic;
}
