import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Meta Ads Optimized (tahap 1):
 * - sumber_informasi pasien: pilihan iklan berbayar (Meta, TikTok, Google)
 * - meta_ads_connections: koneksi akun iklan Meta per klinik (token terenkripsi)
 * - meta_ads_daily / meta_ads_placement_daily: cache insight harian dari Meta
 *
 * Idempotent — dijalankan tiap deploy lewat scripts/apply-security-schema.js.
 */
export class MetaAdsIntegration1790270000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('patients')) {
      await queryRunner.query(
        "ALTER TABLE `patients` MODIFY `sumber_informasi` ENUM('instagram','tiktok','google_maps','facebook','teman_keluarga','lewat_depan_klinik','brosur','iklan_meta','iklan_tiktok','iklan_google','lainnya') NULL",
      );
    }

    if (!(await queryRunner.hasTable('meta_ads_connections'))) {
      await queryRunner.query(`
        CREATE TABLE \`meta_ads_connections\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`clinic_id\` INT NOT NULL,
          \`access_token_enc\` TEXT NOT NULL,
          \`token_expires_at\` DATETIME NULL,
          \`fb_user_id\` VARCHAR(64) NULL,
          \`fb_user_name\` VARCHAR(150) NULL,
          \`ad_account_id\` VARCHAR(40) NULL,
          \`ad_account_name\` VARCHAR(150) NULL,
          \`currency\` VARCHAR(10) NULL,
          \`status\` VARCHAR(20) NOT NULL DEFAULT 'pending',
          \`last_synced_at\` DATETIME NULL,
          \`last_sync_error\` VARCHAR(500) NULL,
          \`connected_by\` INT NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE INDEX \`IDX_meta_ads_conn_clinic\` (\`clinic_id\`)
        ) ENGINE=InnoDB
      `);
    }

    if (!(await queryRunner.hasTable('meta_ads_daily'))) {
      await queryRunner.query(`
        CREATE TABLE \`meta_ads_daily\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`clinic_id\` INT NOT NULL,
          \`ad_account_id\` VARCHAR(40) NOT NULL,
          \`date\` DATE NOT NULL,
          \`campaign_id\` VARCHAR(40) NOT NULL,
          \`campaign_name\` VARCHAR(255) NULL,
          \`adset_name\` VARCHAR(255) NULL,
          \`ad_id\` VARCHAR(40) NOT NULL,
          \`ad_name\` VARCHAR(255) NULL,
          \`spend\` DECIMAL(14,2) NOT NULL DEFAULT 0,
          \`impressions\` INT NOT NULL DEFAULT 0,
          \`reach\` INT NOT NULL DEFAULT 0,
          \`clicks\` INT NOT NULL DEFAULT 0,
          \`link_clicks\` INT NOT NULL DEFAULT 0,
          \`chats\` INT NOT NULL DEFAULT 0,
          \`leads\` INT NOT NULL DEFAULT 0,
          \`synced_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE INDEX \`IDX_meta_ads_daily_key\` (\`clinic_id\`, \`date\`, \`ad_id\`),
          INDEX \`IDX_meta_ads_daily_clinic_date\` (\`clinic_id\`, \`date\`)
        ) ENGINE=InnoDB
      `);
    }

    if (!(await queryRunner.hasTable('meta_ads_placement_daily'))) {
      await queryRunner.query(`
        CREATE TABLE \`meta_ads_placement_daily\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`clinic_id\` INT NOT NULL,
          \`ad_account_id\` VARCHAR(40) NOT NULL,
          \`date\` DATE NOT NULL,
          \`platform\` VARCHAR(40) NOT NULL,
          \`position\` VARCHAR(60) NOT NULL,
          \`spend\` DECIMAL(14,2) NOT NULL DEFAULT 0,
          \`impressions\` INT NOT NULL DEFAULT 0,
          \`clicks\` INT NOT NULL DEFAULT 0,
          \`chats\` INT NOT NULL DEFAULT 0,
          \`synced_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE INDEX \`IDX_meta_ads_place_key\` (\`clinic_id\`, \`date\`, \`platform\`, \`position\`),
          INDEX \`IDX_meta_ads_place_clinic_date\` (\`clinic_id\`, \`date\`)
        ) ENGINE=InnoDB
      `);
    }
  }

  async down(): Promise<void> {
    // Data iklan dibiarkan; enum lama tidak dikembalikan agar data pasien aman.
  }
}
