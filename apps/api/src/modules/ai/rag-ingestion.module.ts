import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import { MaterialStorageModule } from '../material-storage/material-storage.module';
import { GeminiProvider } from './providers/gemini.provider';
import { RagChunk, RagChunkSchema } from './schemas/rag-chunk.schema';
import { RagDocument, RagDocumentSchema } from './schemas/rag-document.schema';
import { PdfTextExtractionService } from './services/pdf-text-extraction.service';
import { RagIngestionService } from './services/rag-ingestion.service';

@Module({
  imports: [
    ConfigModule,
    MaterialStorageModule,
    MongooseModule.forFeature([
      { name: Course.name, schema: CourseSchema },
      { name: RagDocument.name, schema: RagDocumentSchema },
      { name: RagChunk.name, schema: RagChunkSchema },
    ]),
  ],
  providers: [GeminiProvider, PdfTextExtractionService, RagIngestionService],
  exports: [GeminiProvider, RagIngestionService],
})
export class RagIngestionModule {}
