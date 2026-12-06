import { ConfigService } from '@nestjs/config';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { CacheService } from '../src/core/cache/cache.service';
import { CoursesService } from '../src/modules/courses/courses.service';
import { CourseSchema } from '../src/modules/courses/schemas/course.schema';
import { RegistrationsService } from '../src/modules/registrations/registrations.service';
import { CourseRegistrationSchema } from '../src/modules/registrations/schemas/course-registration.schema';
import { RegistrationTermSchema } from '../src/modules/registrations/schemas/registration-term.schema';
import { StudentProfileSchema } from '../src/modules/students/schemas/student-profile.schema';

it('reads approved courses and safe book cards for the resolved term from MongoDB', async () => {
  const uri = new URL(process.env.MONGODB_URI ?? '');
  if (
    uri.protocol !== 'mongodb:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname) ||
    !/(?:test|e2e)$/.test(uri.pathname) ||
    uri.username ||
    uri.password ||
    uri.search
  ) {
    throw new Error('Syllabus fixtures require isolated localhost MongoDB');
  }
  const conn = await mongoose
    .createConnection(uri.href, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 5000,
    })
    .asPromise();
  const suffix = randomUUID().replaceAll('-', '');
  const courses = conn.model(
    'Course',
    CourseSchema,
    `syllabi_courses_${suffix}`,
  );
  const registrations = conn.model(
    'Registration',
    CourseRegistrationSchema,
    `syllabi_reg_${suffix}`,
  );
  const profiles = conn.model(
    'Profile',
    StudentProfileSchema,
    `syllabi_profiles_${suffix}`,
  );
  const terms = conn.model(
    'Term',
    RegistrationTermSchema,
    `syllabi_terms_${suffix}`,
  );
  const config = new ConfigService();
  const cache = new CacheService(config);
  const period = Object.assign(
    Object.create(RegistrationsService.prototype) as RegistrationsService,
    { registrationTermModel: terms },
  );
  const service = new CoursesService(
    courses as never,
    {} as never,
    registrations as never,
    profiles as never,
    {} as never,
    config,
    cache,
    period,
  );
  const studentId = new mongoose.Types.ObjectId();
  const bookId = new mongoose.Types.ObjectId();
  const academicYear = '2026-2027';
  try {
    await Promise.all([
      profiles.collection.insertOne({
        userId: studentId,
        academicYear,
        semester: 'first',
        department: 'BIS',
        level: '2',
      }),
      terms.collection.insertMany([
        { academicYear, semester: 'first', isCurrent: true, isOpen: false },
        { academicYear, semester: 'second', isCurrent: true, isOpen: true },
      ]),
      courses.collection.insertMany([
        { code: 'FIRST', name: 'First', isActive: true },
        {
          _id: bookId,
          code: 'SECOND',
          name: 'Second',
          isActive: true,
          syllabusPdfData: 'c3ludGhldGlj',
          legacyMaterialSource: { base64: 'private' },
        },
        { code: 'EXTRA', name: 'Unregistered', isActive: true },
      ]),
      registrations.collection.insertMany([
        {
          studentId,
          academicYear,
          semester: 'first',
          courses: ['FIRST'],
          status: 'approved',
        },
        {
          studentId,
          academicYear,
          semester: 'second',
          courses: ['SECOND'],
          status: 'pending',
        },
      ]),
    ]);
    const getSyllabi = () => service.getStudentSyllabi(studentId.toHexString());
    await expect(getSyllabi()).resolves.toMatchObject({
      academicYear,
      semester: 'second',
      registeredCourses: [],
      availableLevelCourses: [],
    });
    await registrations.updateOne(
      { studentId, semester: 'second' },
      { $set: { status: 'approved' } },
    );
    const aggregate = jest.spyOn(courses, 'aggregate');
    const approved = await getSyllabi();
    expect(approved.registeredCourses).toHaveLength(1);
    expect(approved.registeredCourses[0]).toMatchObject({
      code: 'SECOND',
      isRegistered: true,
      syllabusPdfUrl: `/api/courses/${bookId.toHexString()}/syllabus/download`,
    });
    expect(JSON.stringify(approved)).not.toMatch(
      /syllabusPdfData|legacyMaterialSource|c3ludGhldGlj/,
    );
    await expect(getSyllabi()).resolves.toEqual(approved);
    expect(aggregate).toHaveBeenCalledTimes(1);
    await registrations.updateOne(
      { studentId, semester: 'second' },
      { $set: { courses: [] } },
    );
    await expect(getSyllabi()).resolves.toMatchObject({
      registeredCourses: [],
    });
    await terms.updateOne({ semester: 'second' }, { $set: { isOpen: false } });
    const closed = await getSyllabi();
    expect(closed.semester).toBe('first');
    expect(closed.registeredCourses.map((course) => course.code)).toEqual([
      'FIRST',
    ]);
  } finally {
    await Promise.allSettled(
      [courses, registrations, profiles, terms].map((model) =>
        model.collection.drop(),
      ),
    );
    await cache.onModuleDestroy();
    await conn.close();
  }
}, 60000);
