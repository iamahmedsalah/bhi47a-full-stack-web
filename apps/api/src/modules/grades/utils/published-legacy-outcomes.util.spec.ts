import { Types } from 'mongoose';
import type { Grade } from '../schemas/grade.schema';
import { publishedLegacyOutcomes } from './published-legacy-outcomes.util';

const base: Grade = {
  studentId: new Types.ObjectId(),
  studentCode: '20001',
  courseId: new Types.ObjectId(),
  courseCode: 'TEST101',
  courseName: 'Test course',
  academicYear: '2020-2021',
  semester: 'first',
  examType: 'final',
  grade: 68,
  maxGrade: 100,
  status: 'present',
  isPublished: true,
};

describe('Published legacy outcomes', () => {
  it('keeps an independently published midterm out of a whole-course result', () => {
    const midterm: Grade = {
      ...base,
      examType: 'midterm',
      grade: 29,
      maxGrade: 30,
    };
    expect(publishedLegacyOutcomes([midterm])).toEqual([]);
    expect(publishedLegacyOutcomes([base, midterm])).toMatchObject([
      { officialResult: { official: true, total: 68, totalMax: 100 } },
    ]);
    expect(
      publishedLegacyOutcomes([{ ...base, maxGrade: 60, grade: 40 }, midterm]),
    ).toEqual([]);
  });

  it('preserves complete historical bundles and skips incomplete ones', () => {
    const final: Grade = {
      ...base,
      historicalImport: true,
      grade: 48,
      maxGrade: 60,
    };
    const midterm: Grade = {
      ...final,
      examType: 'midterm',
      grade: 15,
      maxGrade: 20,
    };
    const coursework: Grade = {
      ...final,
      examType: 'coursework',
      grade: 17,
      maxGrade: 20,
    };
    expect(publishedLegacyOutcomes([midterm, final])).toEqual([]);
    expect(publishedLegacyOutcomes([midterm, coursework, final])).toMatchObject(
      [{ officialResult: { official: true, total: 80, totalMax: 100 } }],
    );
  });
});
