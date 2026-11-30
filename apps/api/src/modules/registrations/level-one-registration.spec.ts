import { ForbiddenException, GoneException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { PERMISSIONS } from '@student-portal/shared';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { RegisterLevelOneDto } from './dto/registration.dto';
import { RegistrationsController } from './registrations.controller';
import { RegistrationsService } from './registrations.service';

const scope = {
  academicYear: '2026-2027',
  semester: 'first' as const,
  studentCodes: ['260001', '260002', '260003'],
};
const actor = '500000000000000000000001';
const first = new Types.ObjectId('500000000000000000000002');
const second = new Types.ObjectId('500000000000000000000003');
const third = new Types.ObjectId('500000000000000000000004');

function fixture() {
  const students = [first, second, third].map((userId, index) => ({
    userId,
    studentCode: scope.studentCodes[index],
    department: 'GENERAL',
    enrollmentStatus: 'active',
    level: index === 2 ? '2' : '1',
  }));
  const courses = ['TEST101', 'TEST102'].map((code) => ({
    code,
    name: code,
    department: 'GENERAL',
    semester: 'first',
    academicLevel: '1',
    isActive: true,
    creditHours: 3,
  }));
  function selected<T>(data: T) {
    return { select: () => ({ lean: () => Promise.resolve(data) }) };
  }
  const create = jest.fn().mockResolvedValue({});
  const checkTerm = jest.fn().mockResolvedValue({});
  const service = Object.assign(
    Object.create(RegistrationsService.prototype) as RegistrationsService,
    {
      assertRegistrationTermOpen: checkTerm,
      studentProfileModel: { find: () => selected(students) },
      academicProfileModel: { find: () => selected([]) },
      registrationModel: {
        find: () => selected([{ studentId: second }]),
        create,
      },
      courseModel: { find: () => ({ lean: () => Promise.resolve(courses) }) },
    },
  );
  return { service, create, checkTerm };
}

describe('Manual Level 1 registration', () => {
  it('requires the new grant and disables the old endpoint', () => {
    for (const endpoint of [
      'registerLevelOne',
      'levelOneRegistrationOptions',
    ]) {
      const handler: unknown = Object.getOwnPropertyDescriptor(
        RegistrationsController.prototype,
        endpoint,
      )?.value;
      if (typeof handler !== 'function') throw new Error(`Missing ${endpoint}`);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
        PERMISSIONS.REGISTRATION_LEVEL_ONE_REGISTER,
      ]);
    }
    expect(() =>
      RegistrationsController.prototype.retiredAutoRegistration(),
    ).toThrow(GoneException);
  });

  it('requires explicit students, courses and a term', async () => {
    expect(
      await validate(plainToInstance(RegisterLevelOneDto, scope)),
    ).not.toHaveLength(0);
    expect(
      await validate(
        plainToInstance(RegisterLevelOneDto, {
          ...scope,
          studentCodes: [],
          courseCodes: ['TEST102'],
        }),
      ),
    ).not.toHaveLength(0);
    expect(
      await validate(
        plainToInstance(RegisterLevelOneDto, {
          ...scope,
          courseCodes: ['TEST102'],
        }),
      ),
    ).toHaveLength(0);
  });

  it('registers the chosen courses only and skips existing and ineligible students', async () => {
    const { service, create, checkTerm } = fixture();
    const options = await service.levelOneRegistrationOptions(scope);
    expect(options.courses.map(({ code }) => code)).toEqual([
      'TEST101',
      'TEST102',
    ]);
    expect(
      await service.registerLevelOne(
        { ...scope, courseCodes: ['TEST102'] },
        actor,
      ),
    ).toEqual({
      results: [
        { studentCode: '260001', status: 'registered' },
        { studentCode: '260002', status: 'existing' },
        { studentCode: '260003', status: 'ineligible' },
      ],
    });
    expect(checkTerm).toHaveBeenCalledWith(scope.academicYear, scope.semester);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: first,
        courses: ['TEST102'],
        totalCreditHours: 3,
        source: 'advisor',
        approvedBy: new Types.ObjectId(actor),
      }),
    );
  });

  it('rejects a closed term and treats a concurrent insert as an existing registration', async () => {
    const { service, create, checkTerm } = fixture();
    const request = { ...scope, courseCodes: ['TEST102'] };
    checkTerm.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.registerLevelOne(request, actor)).rejects.toThrow(
      ForbiddenException,
    );
    expect(create).not.toHaveBeenCalled();
    create.mockRejectedValueOnce({ code: 11000 });
    expect((await service.registerLevelOne(request, actor)).results[0]).toEqual(
      { studentCode: '260001', status: 'existing' },
    );
  });
});
