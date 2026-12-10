import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { QUIZ_QUESTION_MARKS } from '@student-portal/shared';
import {
  quizOptionImages,
  type QuestionType,
  type QuizOptionImage,
} from './quiz.schema';

@Schema({ collection: 'question_bank_questions', timestamps: true })
export class QuestionBankQuestion {
  @Prop({ type: Number, select: false })
  referenceVersion?: number;
  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  courseId!: Types.ObjectId;

  @Prop({ type: String, enum: ['mcq', 'true_false'], required: true })
  type!: QuestionType;

  @Prop({ required: true })
  text!: string;

  @Prop({ type: [String], required: true })
  options!: string[];

  @Prop({ required: true })
  correctOptionIndex!: number;

  @Prop({ required: true, enum: QUIZ_QUESTION_MARKS })
  points!: number;

  @Prop()
  explanation?: string;

  @Prop()
  imageId?: string;

  @Prop(quizOptionImages)
  optionImages?: QuizOptionImage[];

  @Prop({ type: String, enum: ['manual', 'excel'], required: true })
  source!: 'manual' | 'excel';

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId;

  @Prop({ required: true })
  contentHash!: string;

  @Prop({ default: false })
  isArchived!: boolean;

  @Prop({ type: Date })
  archivedAt?: Date;

  @Prop({ type: Date })
  purgeAt?: Date;
}

export const QuestionBankSchema =
  SchemaFactory.createForClass(QuestionBankQuestion);
QuestionBankSchema.index({ courseId: 1, contentHash: 1 }, { unique: true });
QuestionBankSchema.index({ isArchived: 1, purgeAt: 1 });
QuestionBankSchema.index({
  courseId: 1,
  isArchived: 1,
  createdAt: -1,
  _id: -1,
});
QuestionBankSchema.index({
  courseId: 1,
  isArchived: 1,
  type: 1,
  createdAt: -1,
  _id: -1,
});
QuestionBankSchema.index({
  courseId: 1,
  isArchived: 1,
  createdBy: 1,
  createdAt: -1,
  _id: -1,
});
