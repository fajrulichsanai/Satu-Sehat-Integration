import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MetaAdsConnection } from './entities/meta-ads-connection.entity';
import { MetaAdsDaily } from './entities/meta-ads-daily.entity';
import { MetaAdsPlacementDaily } from './entities/meta-ads-placement-daily.entity';
import { MetaGraphClient } from './meta-graph.client';
import { MetaAdsConnectionService } from './meta-ads-connection.service';
import { MetaAdsSyncService } from './meta-ads-sync.service';
import { MetaAdsReportService } from './meta-ads-report.service';
import {
  MarketingReportController,
  MetaAdsIntegrationController,
} from './meta-ads.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MetaAdsConnection,
      MetaAdsDaily,
      MetaAdsPlacementDaily,
    ]),
  ],
  controllers: [MetaAdsIntegrationController, MarketingReportController],
  providers: [
    MetaGraphClient,
    MetaAdsConnectionService,
    MetaAdsSyncService,
    MetaAdsReportService,
  ],
  exports: [MetaAdsReportService],
})
export class MetaAdsModule {}
