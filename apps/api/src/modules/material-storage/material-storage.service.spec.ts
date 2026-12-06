import {
  mkdtemp,
  readFile,
  writeFile,
  mkdir,
  access,
  truncate,
  lstat,
  rm,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  COURSE_BOOK_MAX_BYTES,
  COURSE_MATERIAL_MAX_BYTES,
} from '@student-portal/shared';
import { MaterialStorageService } from './material-storage.service';
import { publicMaterialResponse } from './material-response';
import express from 'express';
import JSZip from 'jszip';
import request from 'supertest';

describe('private teaching file storage', () => {
  let root: string;
  let storage: MaterialStorageService;
  const pdf = Buffer.from('%PDF-1.7\nprivate course content');
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'portal-material-test-'));
    storage = new MaterialStorageService({
      get: (key: string) => (key === 'MATERIALS_ROOT' ? root : undefined),
    } as ConfigService);
    await storage.initialize();
    jest.spyOn(storage, 'checkCapacity').mockResolvedValue();
  });
  afterEach(async () => {
    if (!root.startsWith(join(tmpdir(), 'portal-material-test-')))
      throw new Error('Invalid test cleanup directory');
    await rm(root, { recursive: true, force: true });
  });

  async function upload(name = 'book.pdf', bytes = pdf) {
    const path = join(storage.temporaryDirectory, randomUUID());
    await writeFile(path, bytes);
    return {
      path,
      originalname: name,
      mimetype: 'application/pdf',
      size: bytes.length,
    };
  }

  it('promotes bytes atomically using a random key and checksum', async () => {
    const file = await upload('../../private.pdf');
    const result = await storage.save(file, true);
    expect(result.storageKey).toMatch(/^files\/[0-9a-f-]{36}$/);
    expect(await readFile(storage.pathFor(result.storageKey))).toEqual(pdf);
    expect(result.sha256).toBe(createHash('sha256').update(pdf).digest('hex'));
    await expect(access(file.path)).rejects.toThrow();
    if (process.platform !== 'win32')
      expect(
        (await lstat(storage.pathFor(result.storageKey))).mode & 0o777,
      ).toBe(0o640);
  });

  it.each([
    '../secret',
    'files/../../secret',
    '/etc/passwd',
    'files/not-a-uuid',
  ])('rejects invalid storage key %s', (key) => {
    expect(() => storage.pathFor(key)).toThrow('Invalid storage key');
  });

  it('rejects a forged PDF and unsupported extension', async () => {
    await expect(
      storage.save(
        await upload('book.pdf', Buffer.from('<script>bad</script>')),
        true,
      ),
    ).rejects.toThrow('content');
    await expect(storage.save(await upload('book.exe'), false)).rejects.toThrow(
      'Unsupported',
    );
  });

  it('packages mixed types and preserves Arabic and duplicate filenames', async () => {
    const csv = Buffer.from('﻿الاسم,الدرجة\nأحمد,90');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const files = await Promise.all([
      upload('lecture.pdf'),
      upload('lecture.pdf'),
      upload('درجات.csv', csv),
      upload('diagram.png', png),
    ]);
    const { stored, attachments } = await storage.saveBundle(
      files,
      'المحاضرة الأولى',
    );
    expect(stored.originalName).toBe('المحاضرة الأولى.zip');
    const archive = await JSZip.loadAsync(
      await readFile(storage.pathFor(stored.storageKey)),
      { checkCRC32: true },
    );
    expect(Object.keys(archive.files)).toEqual([
      'lecture.pdf',
      'lecture (2).pdf',
      'درجات.csv',
      'diagram.png',
    ]);
    expect(attachments.map(({ name }) => name)).toEqual(
      Object.keys(archive.files),
    );
    expect(await archive.file('lecture (2).pdf')!.async('nodebuffer')).toEqual(
      pdf,
    );
    expect(await archive.file('درجات.csv')!.async('nodebuffer')).toEqual(csv);
    expect(await archive.file('diagram.png')!.async('nodebuffer')).toEqual(png);
  });

  it('rejects over-limit bundles and disguised binary CSV', async () => {
    const large = await upload();
    await truncate(large.path, COURSE_MATERIAL_MAX_BYTES);
    await expect(
      storage.saveBundle([large, await upload()], 'Lecture'),
    ).rejects.toThrow('total limit');
    await expect(
      storage.save(
        await upload('fake.csv', Buffer.from([0, 255, 0, 1])),
        false,
      ),
    ).rejects.toThrow('CSV');
  });

  it('rejects a renamed ZIP presented as an Office document', async () => {
    await expect(
      storage.save(
        await upload('book.docx', Buffer.from('PK\x03\x04arbitrary content')),
        false,
      ),
    ).rejects.toThrow('Office');
  });

  it.each([
    [true, COURSE_BOOK_MAX_BYTES],
    [false, COURSE_MATERIAL_MAX_BYTES],
  ])('enforces the exact size boundary (book=%s)', async (book, maximum) => {
    const file = await upload();
    await truncate(file.path, maximum + 1);
    await expect(storage.save(file, book)).rejects.toThrow('size');
    await truncate(file.path, maximum);
    expect((await storage.save(file, book)).size).toBe(maximum);
  });

  it('fails closed during maintenance and releases writer leases', async () => {
    const release = await storage.beginMutation();
    await release();
    await mkdir(join(root, '.maintenance'));
    await expect(storage.beginMutation()).rejects.toThrow('maintenance');
  });

  it('rejects a full disk without promoting the upload', async () => {
    jest
      .spyOn(storage, 'checkCapacity')
      .mockRejectedValue(new Error('Disk full'));
    const file = await upload();
    await expect(storage.save(file, true)).rejects.toThrow('Disk full');
    expect(await readFile(file.path)).toEqual(pdf);
  });

  it('cleans temporary failures without deleting paths outside the temporary directory', async () => {
    const file = await upload();
    const outside = join(root, 'retained.pdf');
    await writeFile(outside, pdf);
    await storage.discardTemporary(file.path);
    await storage.discardTemporary(outside);
    await expect(access(file.path)).rejects.toThrow();
    expect(await readFile(outside)).toEqual(pdf);
  });

  it('authorizes through an internal Nginx URI and never exposes a physical path', async () => {
    const result = await storage.save(await upload(), true);
    const nginx = new MaterialStorageService({
      get: (key: string) => (key === 'MATERIALS_ROOT' ? root : 'nginx'),
    } as ConfigService);
    const res = { setHeader: jest.fn(), end: jest.fn() };
    await nginx.deliver(result, res as never, true);
    expect(res.setHeader).toHaveBeenCalledWith(
      'X-Accel-Redirect',
      `/_private-materials/${result.storageKey}`,
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store',
    );
  });

  it('returns a controlled error when a file is missing', async () => {
    const result = await storage.save(await upload(), true);
    expect(await storage.exists(result)).toBe(true);
    await storage.removeUncommitted(result);
    expect(await storage.exists(result)).toBe(false);
    await expect(storage.deliver(result, {} as never)).rejects.toThrow(
      'missing',
    );
  });

  it('streams full files, byte ranges and HEAD responses without buffering the file', async () => {
    const result = await storage.save(await upload(), true);
    const app = express();
    app.get('/file', (_req, res, next) => {
      void storage.deliver(result, res, true).catch(next);
    });
    const full = await request(app).get('/file').expect(200);
    expect(full.body).toEqual(pdf);
    const partial = await request(app)
      .get('/file')
      .set('Range', 'bytes=0-4')
      .expect(206);
    expect(partial.body).toEqual(Buffer.from('%PDF-'));
    expect(partial.headers['content-range']).toBe(`bytes 0-4/${pdf.length}`);
    const suffix = await request(app)
      .get('/file')
      .set('Range', 'bytes=-7')
      .expect(206);
    expect(suffix.body).toEqual(pdf.subarray(-7));
    await request(app).get('/file').set('Range', 'bytes=999-').expect(416);
    await request(app).get('/file').set('Range', 'bytes=0-1,4-5').expect(416);
    const head = await request(app).head('/file').expect(200);
    expect(head.headers['content-length']).toBe(String(pdf.length));
    expect(head.text).toBeUndefined();
  });

  it('uses an ASCII fallback and preserves a Unicode filename in direct delivery', async () => {
    const result = await storage.save(await upload(), true);
    result.originalName = 'مذكرة (١).ملف';
    const app = express();
    app.get('/file', (_req, res, next) => {
      void storage.deliver(result, res, true).catch(next);
    });
    const response = await request(app).get('/file').expect(200);
    const disposition = response.headers['content-disposition'];
    expect(disposition).toMatch(
      /^inline; filename="material"; filename\*=UTF-8''/,
    );
    expect(decodeURIComponent(disposition.split("''")[1])).toBe(
      result.originalName,
    );
    expect(response.body).toEqual(pdf);
  });

  it('redacts new storage references and legacy Base64 from nested responses', () => {
    const result = publicMaterialResponse({
      items: [
        {
          _id: 'course',
          syllabusPdfUrl: 'data:application/pdf;base64,SECRET',
          syllabusPdfData: 'SECRET',
          syllabusFile: { storageKey: 'SECRET' },
          legacyMaterialSource: { base64: 'SECRET' },
        },
      ],
      materials: [
        {
          _id: 'material',
          courseId: 'course',
          type: 'lecture',
          fileUrl: 'https://public.example/book',
          storedFile: { storageKey: 'SECRET' },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('SECRET');
    expect(JSON.stringify(result)).not.toContain('public.example');
    expect(JSON.stringify(result)).toContain(
      '/api/courses/course/syllabus/download',
    );
    expect(JSON.stringify(result)).toContain(
      '/api/courses/materials/material/download',
    );
  });
});
