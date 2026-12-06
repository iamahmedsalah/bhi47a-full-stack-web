import type { PipelineStage } from 'mongoose';

export function studentSyllabusCardPipeline(codes: string[]): PipelineStage[] {
  return [
    { $match: { code: { $in: codes }, isActive: true } },
    { $sort: { code: 1 } },
    {
      $project: {
        code: 1,
        name: 1,
        nameAr: 1,
        nameEn: 1,
        level: 1,
        academicLevel: 1,
        semester: 1,
        department: 1,
        curricula: 1,
        type: 1,
        offeredTerms: 1,
        creditHours: 1,
        coverImageUrl: 1,
        doctorId: 1,
        doctorIds: 1,
        doctors: 1,
        doctorName: 1,
        doctorNameAr: 1,
        syllabusFile: 1,
        syllabusPdfName: 1,
        syllabusUpdatedAt: 1,
        hasSyllabus: {
          $or: [
            { $ifNull: ['$syllabusFile', false] },
            { $ne: [{ $ifNull: ['$syllabusPdfUrl', ''] }, ''] },
            { $ne: [{ $ifNull: ['$syllabusPdfData', ''] }, ''] },
          ],
        },
      },
    },
  ];
}
