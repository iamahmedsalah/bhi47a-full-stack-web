import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateQuizDto, UpdateQuizDto } from './quiz.dto';

describe('quiz question mark defaults', () => {
  const defaultErrors = (value?: unknown) =>
    [CreateQuizDto, UpdateQuizDto].map((Dto) =>
      validateSync(
        plainToInstance<object, { questionMarkDefaults: unknown }>(
          Dto,
          { questionMarkDefaults: value },
          { enableImplicitConversion: true },
        ),
        {
          whitelist: true,
          forbidNonWhitelisted: true,
        },
      ).some((error) => error.property === 'questionMarkDefaults'),
    );

  it('accepts an absent setting and valid quarter increments', () => {
    expect(defaultErrors()).toEqual([false, false]);
    expect(defaultErrors({ mcq: 0.25, true_false: 5 })).toEqual([false, false]);
    expect(defaultErrors({ mcq: 1.25, true_false: 0.5 })).toEqual([
      false,
      false,
    ]);
  });

  it.each([0, -0.25, 5.25, 0.3, '0.5', true])(
    'rejects invalid marks %p',
    (points) => {
      expect(defaultErrors({ mcq: points, true_false: 1 })).toEqual([
        true,
        true,
      ]);
      expect(defaultErrors({ mcq: 1, true_false: points })).toEqual([
        true,
        true,
      ]);
    },
  );

  it('requires both known question types when the setting is sent', () => {
    expect(defaultErrors({ mcq: 1 })).toEqual([true, true]);
    expect(defaultErrors({ mcq: 1, true_false: 1, other: 1 })).toEqual([
      true,
      true,
    ]);
    expect(defaultErrors(null)).toEqual([true, true]);
    expect(defaultErrors([{ mcq: 1, true_false: 1 }])).toEqual([true, true]);
  });
});
