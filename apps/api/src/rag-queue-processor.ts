import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { SandboxedJob } from 'bullmq';
import { MetricsModule } from './core/metrics/metrics.module';
import { DatabaseModule } from './database/database.module';
import { RagIngestionModule } from './modules/ai/rag-ingestion.module';
import {
  RagIngestionService,
  type RagIngestionJobPayload,
} from './modules/ai/services/rag-ingestion.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    MetricsModule,
    DatabaseModule,
    RagIngestionModule,
  ],
})
class RagProcessorModule {}

async function openIngestionService() {
  const application = await NestFactory.createApplicationContext(
    RagProcessorModule,
    { abortOnError: false },
  );
  return application.get(RagIngestionService);
}

let ingestion: Promise<RagIngestionService> | undefined;

export default async function ingestSyllabus(
  job: SandboxedJob<RagIngestionJobPayload>,
) {
  ingestion ??= openIngestionService().catch((error: unknown) => {
    ingestion = undefined;
    throw error;
  });
  const service = await ingestion;
  return service.ingestCourseSyllabus(job.data.courseId, job.data.sha256);
}
