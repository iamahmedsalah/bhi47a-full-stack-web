import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

@Schema({ collection: 'quiz_question_images', timestamps: true })
export class QuizImage {
  @Prop({ type: Types.ObjectId, required: true })
  courseId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  uploadedBy!: Types.ObjectId;

  @Prop({ required: true })
  publicId!: string;

  @Prop({ required: true })
  deliveryPath!: string;

  @Prop()
  contentDigest?: string;

  @Prop({ required: true })
  contentType!: string;

  @Prop({ required: true })
  width!: number;

  @Prop({ required: true })
  height!: number;

  @Prop({ required: true })
  bytes!: number;

  @Prop({ default: false })
  retained!: boolean;

  @Prop({ default: false })
  deleting!: boolean;
}

export const QuizImageSchema = SchemaFactory.createForClass(QuizImage);
QuizImageSchema.index({ retained: 1, createdAt: 1 });
