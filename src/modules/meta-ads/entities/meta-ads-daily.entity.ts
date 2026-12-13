import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

const num = {
  to: (v: number) => v,
  from: (v: string | number | null) => (v == null ? 0 : Number(v)),
};

/** Insight harian per iklan (cache dari Meta Marketing API). */
@Entity('meta_ads_daily')
@Index(['clinicId', 'date', 'adId'], { unique: true })
@Index(['clinicId', 'date'])
export class MetaAdsDaily {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'clinic_id', type: 'int' })
  clinicId: number;

  @Column({ name: 'ad_account_id', type: 'varchar', length: 40 })
  adAccountId: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ name: 'campaign_id', type: 'varchar', length: 40 })
  campaignId: string;

  @Column({
    name: 'campaign_name',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  campaignName: string | null;

  @Column({ name: 'adset_name', type: 'varchar', length: 255, nullable: true })
  adsetName: string | null;

  @Column({ name: 'ad_id', type: 'varchar', length: 40 })
  adId: string;

  @Column({ name: 'ad_name', type: 'varchar', length: 255, nullable: true })
  adName: string | null;

  @Column('decimal', { precision: 14, scale: 2, default: 0, transformer: num })
  spend: number;

  @Column({ type: 'int', default: 0 })
  impressions: number;

  @Column({ type: 'int', default: 0 })
  reach: number;

  @Column({ type: 'int', default: 0 })
  clicks: number;

  @Column({ name: 'link_clicks', type: 'int', default: 0 })
  linkClicks: number;

  @Column({ type: 'int', default: 0 })
  chats: number;

  @Column({ type: 'int', default: 0 })
  leads: number;

  @Column({
    name: 'synced_at',
    type: 'datetime',
    precision: 6,
    default: () => 'CURRENT_TIMESTAMP(6)',
  })
  syncedAt: Date;
}
