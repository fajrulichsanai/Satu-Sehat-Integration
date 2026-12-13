import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

const num = {
  to: (v: number) => v,
  from: (v: string | number | null) => (v == null ? 0 : Number(v)),
};

/** Insight harian per penempatan (Feed, Reels, Story, ...) tingkat akun. */
@Entity('meta_ads_placement_daily')
@Index(['clinicId', 'date', 'platform', 'position'], { unique: true })
@Index(['clinicId', 'date'])
export class MetaAdsPlacementDaily {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'clinic_id', type: 'int' })
  clinicId: number;

  @Column({ name: 'ad_account_id', type: 'varchar', length: 40 })
  adAccountId: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'varchar', length: 40 })
  platform: string;

  @Column({ type: 'varchar', length: 60 })
  position: string;

  @Column('decimal', { precision: 14, scale: 2, default: 0, transformer: num })
  spend: number;

  @Column({ type: 'int', default: 0 })
  impressions: number;

  @Column({ type: 'int', default: 0 })
  clicks: number;

  @Column({ type: 'int', default: 0 })
  chats: number;

  @Column({
    name: 'synced_at',
    type: 'datetime',
    precision: 6,
    default: () => 'CURRENT_TIMESTAMP(6)',
  })
  syncedAt: Date;
}
