import * as ExcelJS from 'exceljs';
import { StudentsService } from './students.service';

describe('Tuition status workbook', () => {
  async function fixture(rows: string[][]) {
    const lean = jest.fn().mockResolvedValue([{ studentCode: '00123' }]);
    const find = jest.fn().mockReturnValue({ select: () => ({ lean }) });
    const transaction = jest.fn();
    const service: StudentsService = Object.assign(
      Object.create(StudentsService.prototype),
      { studentProfileModel: { find, db: { transaction } } },
    );
    const template = await service.generateTuitionStatusTemplate();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(template).buffer);
    const sheet = workbook.worksheets[0];
    rows.forEach((row) => sheet.addRow(row));
    return {
      service,
      find,
      transaction,
      file: {
        originalname: 'status.xlsx',
        buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      },
    };
  }

  it('previews a valid exempt row without starting a write transaction', async () => {
    const { service, find, transaction, file } = await fixture([
      ['00123', 'معفى'],
    ]);
    await expect(
      service.importTuitionStatusWorkbook(file, false),
    ).resolves.toEqual({
      totalRows: 1,
      updatedCount: 0,
      errorCount: 0,
      errors: [],
    });
    expect(find).toHaveBeenCalledWith({ studentCode: { $in: ['00123'] } });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('reports duplicate, invalid and unknown row numbers before applying', async () => {
    const { service, file } = await fixture([
      ['00123', 'paid'],
      ['٠٠١٢٣', 'unpaid'],
      ['00124', 'incorrect'],
      ['00125', 'paid'],
    ]);
    await expect(
      service.importTuitionStatusWorkbook(file, false),
    ).resolves.toEqual({
      totalRows: 4,
      updatedCount: 0,
      errorCount: 3,
      errors: [
        'Row 3: Duplicate student code',
        'Row 4: Invalid payment status',
        'Row 5: Unknown student code',
      ],
    });
  });
});
