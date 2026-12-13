import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Katalog iklan Meta per klinik (nama, kampanye, gambar) — untuk pilihan
 * "pasien melihat iklan yang mana" di form pendaftaran pasien.
 */
@Entity('meta_ads_ads')
@Index(['clinicId', 'adId'], { unique: true })
export class MetaAdsAd {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'clinic_id', type: 'int' })
  clinicId: number;

  @Column({ name: 'ad_account_id', type: 'varchar', length: 40 })
  adAccountId: string;

  @Column({ name: 'ad_id', type: 'varchar', length: 40 })
  adId: string;

  @Column({ name: 'ad_name', type: 'varchar', length: 255, nullable: true })
  adName: string | null;

  @Column({ name: 'campaign_id', type: 'varchar', length: 40, nullable: true })
  campaignId: string | null;

  @Column({
    name: 'campaign_name',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  campaignName: string | null;

  @Column({ name: 'adset_name', type: 'varchar', length: 255, nullable: true })
  adsetName: string | null;

  @Column({
    name: 'effective_status',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  effectiveStatus: string | null;

  @Column({ name: 'thumbnail_url', type: 'text', nullable: true })
  thumbnailUrl: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 6 })
  updatedAt: Date;
}
