import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum MetaAdsConnectionStatus {
  /** Sudah login Facebook, belum memilih akun iklan. */
  PENDING = 'pending',
  ACTIVE = 'active',
  /** Token kedaluwarsa/dicabut — owner perlu menghubungkan ulang. */
  EXPIRED = 'expired',
}

/** Koneksi akun iklan Meta milik satu klinik. Token disimpan terenkripsi. */
@Entity('meta_ads_connections')
@Index(['clinicId'], { unique: true })
export class MetaAdsConnection {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'clinic_id', type: 'int' })
  clinicId: number;

  @Column({ name: 'access_token_enc', type: 'text', select: false })
  accessTokenEnc: string;

  @Column({ name: 'token_expires_at', type: 'datetime', nullable: true })
  tokenExpiresAt: Date | null;

  @Column({ name: 'fb_user_id', type: 'varchar', length: 64, nullable: true })
  fbUserId: string | null;

  @Column({
    name: 'fb_user_name',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  fbUserName: string | null;

  @Column({
    name: 'ad_account_id',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  adAccountId: string | null;

  @Column({
    name: 'ad_account_name',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  adAccountName: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  currency: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: MetaAdsConnectionStatus.PENDING,
  })
  status: MetaAdsConnectionStatus;

  @Column({ name: 'last_synced_at', type: 'datetime', nullable: true })
  lastSyncedAt: Date | null;

  @Column({
    name: 'last_sync_error',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  lastSyncError: string | null;

  @Column({ name: 'connected_by', type: 'int', nullable: true })
  connectedBy: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
