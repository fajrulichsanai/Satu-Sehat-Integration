import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Atribusi pasien ke iklan Meta tertentu:
 * - patients.meta_ad_id / meta_campaign_id: iklan yang dilihat pasien
 *   (dipilih admin saat pendaftaran, hanya bila sumber = iklan_meta)
 * - meta_ads_ads: katalog iklan per klinik (nama, kampanye, gambar) untuk
 *   pilihan di form pasien
 *
 * Idempotent — dijalankan tiap deploy lewat scripts/apply-security-schema.js.
 */
export class PatientMetaAdAttribution1790280000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('patients')) {
      if (!(await queryRunner.hasColumn('patients', 'meta_ad_id'))) {
        await queryRunner.query(
          'ALTER TABLE `patients` ADD `meta_ad_id` VARCHAR(40) NULL',
        );
      }
      if (!(await queryRunner.hasColumn('patients', 'meta_campaign_id'))) {
        await queryRunner.query(
          'ALTER TABLE `patients` ADD `meta_campaign_id` VARCHAR(40) NULL',
        );
      }
      const [idx] = await queryRunner.query(
        "SELECT COUNT(*) c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'patients' AND index_name = 'IDX_patients_clinic_meta_ad'",
      );
      if (!Number(idx?.c)) {
        await queryRunner.query(
          'CREATE INDEX `IDX_patients_clinic_meta_ad` ON `patients` (`clinic_id`, `meta_ad_id`)',
        );
      }
    }

    if (!(await queryRunner.hasTable('meta_ads_ads'))) {
      await queryRunner.query(`
        CREATE TABLE \`meta_ads_ads\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`clinic_id\` INT NOT NULL,
          \`ad_account_id\` VARCHAR(40) NOT NULL,
          \`ad_id\` VARCHAR(40) NOT NULL,
          \`ad_name\` VARCHAR(255) NULL,
          \`campaign_id\` VARCHAR(40) NULL,
          \`campaign_name\` VARCHAR(255) NULL,
          \`adset_name\` VARCHAR(255) NULL,
          \`effective_status\` VARCHAR(40) NULL,
          \`thumbnail_url\` TEXT NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE INDEX \`IDX_meta_ads_ads_key\` (\`clinic_id\`, \`ad_id\`)
        ) ENGINE=InnoDB
      `);
    }
  }

  async down(): Promise<void> {
    // Data atribusi dibiarkan.
  }
}
