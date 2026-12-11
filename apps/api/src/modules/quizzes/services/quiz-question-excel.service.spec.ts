import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { QuizQuestionExcelService } from './quiz-question-excel.service';

describe('Quiz question spreadsheets', () => {
  const service = new QuizQuestionExcelService();

  it.each(['xlsx', 'csv'] as const)(
    'round-trips the %s template with B, T and F examples and ignores instructions',
    async (format) => {
      const file = await service.generateSampleTemplate(format);
      const parsed = await service.parseQuestionsFile(
        file.buffer,
        file.filename,
      );
      expect(parsed.errors).toEqual([]);
      expect(parsed.questions).toHaveLength(3);
      expect(parsed.questions.map((q) => q.correctOptionIndex)).toEqual([
        1, 0, 1,
      ]);
      expect(parsed.questions.map((q) => q.type)).toEqual([
        'mcq',
        'true_false',
        'true_false',
      ]);
      if (format === 'csv') {
        expect(file.buffer.toString('utf8').startsWith('\uFEFF')).toBe(true);
        expect(file.buffer.toString('utf8')).toContain('instructions');
      } else {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(
          file.buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
        );
        const help = workbook.getWorksheet('Instructions');
        expect(help?.rowCount).toBeGreaterThan(5);
        expect(help?.getCell('B3').text).toContain('B means option_b');
        expect(help?.getCell('C3').text).toContain('الخيار الثاني');
        // Excel sheet order is editable: instructions must never become questions.
        if (help) (help as any).orderNo = 0;
        const reordered = await workbook.xlsx.writeBuffer();
        expect(
          (
            await service.parseQuestionsFile(
              Buffer.from(reordered),
              'edited.xlsx',
            )
          ).questions,
        ).toHaveLength(3);
      }
    },
  );

  it('imports the V2 Excel samples without errors and explains how to attach images', async () => {
    const template = await service.generateSampleTemplate('xlsx', true);
    const parsed = await service.parseQuestionsFile(
      template.buffer,
      template.filename,
      true,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.validCount).toBe(3);
    expect(parsed.questions.map((question) => question.points)).toEqual([
      0.5, 1, 0.25,
    ]);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      template.buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const help = workbook.getWorksheet('Instructions');
    expect(help?.getColumn(2).values).toContainEqual(
      expect.stringContaining('select Add image'),
    );
  });

  it('maps embedded images and the correct answer through optional blank columns', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Quiz Questions Template');
    sheet.addRow([
      'question_text',
      'type',
      'option_a',
      'option_b',
      'option_c',
      'option_d',
      'correct_answer',
      'question_image',
      'option_c_image',
      'option_d_image',
    ]);
    sheet.addRow([
      'Pick the image',
      'MCQ',
      'First',
      'Second',
      '',
      'Fourth',
      '4',
    ]);
    sheet.addRow([
      'Invalid image target',
      'MCQ',
      'First',
      'Second',
      '',
      '',
      '1',
    ]);
    sheet.addRow([
      'Invalid image column',
      'MCQ',
      'First',
      'Second',
      '',
      '',
      '1',
    ]);
    const imageId = workbook.addImage({
      extension: 'png',
      base64:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    });
    for (const [row, col] of [
      [1, 7],
      [1, 9],
      [2, 8],
      [3, 2],
    ]) {
      sheet.addImage(imageId, {
        tl: { row, col },
        ext: { width: 15, height: 15 },
      });
    }
    const parsed = await service.parseQuestionsFile(
      Buffer.from(await workbook.xlsx.writeBuffer()),
      'images.xlsx',
      true,
    );
    expect(parsed.totalRows).toBe(3);
    expect(parsed.questions).toEqual([
      expect.objectContaining({
        options: ['First', 'Second', 'Fourth'],
        correctOptionIndex: 2,
      }),
    ]);
    expect(parsed.rows[0].images).toEqual([
      expect.objectContaining({
        optionIndex: undefined,
        contentType: 'image/png',
      }),
      expect.objectContaining({ optionIndex: 2, contentType: 'image/png' }),
    ]);
    expect(parsed.errors).toEqual([
      expect.stringMatching(/3: .*empty option/),
      expect.stringMatching(/4: .*image column/),
    ]);
  });

  it('supports quoted commas, escaped quotes, multiline questions and semicolon CSV files', async () => {
    const header =
      'question_text,type,option_a,option_b,option_c,option_d,correct_answer,points';
    const csv = `${header}\r\n"A comma, a quote ""here""\nand a new line",MCQ,one,two,three,four,B,2`;
    const result = await service.parseQuestionsFile(
      Buffer.from(csv),
      'questions.csv',
    );
    expect(result.errors).toEqual([]);
    expect(result.questions[0].text).toBe(
      'A comma, a quote "here"\nand a new line',
    );
    expect(result.questions[0].correctOptionIndex).toBe(1);
    const semicolon = `${header.replaceAll(',', ';')}\nA false statement;TF;True;False;;;F;1`;
    expect(
      (await service.parseQuestionsFile(Buffer.from(semicolon), 'q.csv'))
        .questions[0].correctOptionIndex,
    ).toBe(1);
  });

  it('reports invalid rows and rejects broken CSV quoting', async () => {
    const result = await service.parseQuestionsFile(
      Buffer.from(
        'question_text,type,correct_answer\nInvalid,WRONG,B\nValid,TF,F',
      ),
      'q.csv',
    );
    expect(result.errors).toHaveLength(1);
    expect(result.validCount).toBe(1);
    await expect(
      service.parseQuestionsFile(
        Buffer.from('question_text,type\n"unclosed,TF'),
        'q.csv',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([false, true])(
    'reads formatted Excel text and literal symbols with V2 enabled = %s',
    async (v2) => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Questions');
      sheet.addRow([
        { richText: [{ text: 'question_' }, { text: 'text' }] },
        'type',
        'option_a',
        'option_b',
        'option_c',
        'option_d',
        'correct_answer',
        'points',
        'explanation',
      ]);
      const expression = 'هل (3 < 5) و[8 > 2]؟';
      const option = '(x < 5) & (x > 0)';
      const explanation = 'مثال نصي: <span>قيمة</span>';
      sheet.addRow([
        {
          richText: [
            { text: 'هل ' },
            { text: '(3 < 5)', font: { bold: true } },
            { text: ' و[8 > 2]؟' },
          ],
        },
        'MCQ',
        { richText: [{ text: '(x < 5) &' }, { text: ' (x > 0)' }] },
        { text: 'x ≤ 0', hyperlink: 'https://example.test/option' },
        'x ≥ 5',
        'x = 9',
        option,
        { formula: '1 + 1', result: 2 },
        { formula: 'A2', result: explanation },
      ]);
      sheet.addRow([
        'Missing result',
        'TF',
        'True',
        'False',
        '',
        '',
        'T',
        { formula: '1 + 1' },
      ]);
      sheet.addRow([
        'Excel error',
        'TF',
        'True',
        'False',
        '',
        '',
        'T',
        { error: '#VALUE!' },
      ]);
      sheet.addRow(['(1 < 2)', 'TF', 'True', 'False', '', '', 'T', 1]);

      const parsed = await service.parseQuestionsFile(
        Buffer.from(await workbook.xlsx.writeBuffer()),
        'formatted-questions.xlsx',
        v2,
      );
      expect(parsed.totalRows).toBe(4);
      expect(parsed.errors).toEqual([
        expect.stringMatching(/^Row \/ السطر 3: .*unsaved formula results/),
        expect.stringMatching(/^Row \/ السطر 4: .*Excel errors/),
      ]);
      expect(parsed.questions).toEqual([
        expect.objectContaining({
          text: expression,
          options: [option, 'x ≤ 0', 'x ≥ 5', 'x = 9'],
          correctOptionIndex: 0,
          points: 2,
          explanation,
        }),
        expect.objectContaining({ text: '(1 < 2)' }),
      ]);
    },
  );

  it('retains Excel boolean false and numeric zero options and validates points before import', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Questions');
    sheet.addRow([
      'question_text',
      'type',
      'option_a',
      'option_b',
      'option_c',
      'option_d',
      'correct_answer',
      'points',
    ]);
    sheet.addRow(['False statement', 'TF', true, false, '', '', false, 1]);
    sheet.addRow(['Pick zero', 'MCQ', 0, 1, 2, 3, 'A', 0.5]);
    sheet.addRow(['Invalid marks', 'TF', 'True', 'False', '', '', 'T', 0]);
    const file = await workbook.xlsx.writeBuffer();
    const result = await service.parseQuestionsFile(
      Buffer.from(file),
      'numeric.xlsx',
    );
    expect(result.questions).toHaveLength(2);
    expect(result.questions[0].correctOptionIndex).toBe(1);
    expect(result.questions[1].options[0]).toBe('0');
    expect(result.errors).toHaveLength(1);
  });
});
