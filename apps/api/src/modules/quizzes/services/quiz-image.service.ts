import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import {
  MAX_QUIZ_IMAGE_BYTES,
  QUIZ_IMAGE_MIME_TYPES,
} from '@student-portal/shared';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import type { ClientSession, Model } from 'mongoose';
import { QuizImage } from '../schemas/quiz-image.schema';

const DERIVATIVE = 'c_limit,w_1280,q_auto,f_webp';

export function quizImageDigest(buffer: Buffer) {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

export function quizImageFormat(buffer: Buffer) {
  if (buffer.length < 12) return undefined;
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])))
    return 'jpeg';
  if (
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return 'png';
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  if (
    buffer.toString('ascii', 0, 6) === 'GIF87a' ||
    buffer.toString('ascii', 0, 6) === 'GIF89a'
  )
    return 'gif';
  if (
    buffer.length >= 26 &&
    buffer.toString('ascii', 0, 2) === 'BM' &&
    buffer.readUInt32LE(10) >= 26
  )
    return 'bmp';
  if (buffer.length >= 16 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const boxSize = buffer.readUInt32BE(0);
    if (boxSize >= 16 && boxSize <= buffer.length) {
      if (buffer.toString('ascii', 8, 12) === 'avif') return 'avif';
      for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
        if (buffer.toString('ascii', offset, offset + 4) === 'avif')
          return 'avif';
      }
    }
  }
}

interface CloudinaryImage {
  public_id: string;
  type: string;
  resource_type: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  version: number;
  eager?: Array<{ secure_url?: string; width: number; height: number }>;
}

@Injectable()
export class QuizImageService {
  constructor(
    @InjectModel(QuizImage.name) private readonly images: Model<QuizImage>,
    private readonly config: ConfigService,
  ) {}

  private credentials() {
    const cloud = this.config.get<string>('CLOUDINARY_CLOUD_NAME');
    const key = this.config.get<string>('CLOUDINARY_API_KEY');
    const secret = this.config.get<string>('CLOUDINARY_API_SECRET');
    if (!cloud || !/^[\w-]+$/.test(cloud) || !key || !secret) {
      throw new ServiceUnavailableException(
        'Quiz image storage is unavailable',
      );
    }
    return { cloud, key, secret };
  }

  private signedForm(
    values: Record<string, string>,
    key: string,
    secret: string,
  ) {
    const form = new FormData();
    const params = Object.keys(values)
      .sort()
      .map((name) => `${name}=${values[name]}`)
      .join('&');
    for (const [name, value] of Object.entries(values)) form.set(name, value);
    form.set('api_key', key);
    form.set(
      'signature',
      createHash('sha1')
        .update(params + secret)
        .digest('hex'),
    );
    return form;
  }

  async upload(courseId: string, userId: string, buffer: Buffer) {
    if (buffer.length > MAX_QUIZ_IMAGE_BYTES)
      throw new PayloadTooLargeException(
        'Each quiz image must be 5 MB or smaller',
      );
    const format = quizImageFormat(buffer);
    if (!format)
      throw new BadRequestException(
        'Select a JPG, PNG, WebP, GIF, BMP or AVIF image',
      );

    const { cloud, key, secret } = this.credentials();
    const id = new Types.ObjectId();
    const publicId = `quiz_questions/${courseId}/${String(id)}`;
    const form = this.signedForm(
      {
        timestamp: String(Math.floor(Date.now() / 1000)),
        public_id: publicId,
        type: 'authenticated',
        overwrite: 'false',
        eager: DERIVATIVE,
      },
      key,
      secret,
    );
    form.set(
      'file',
      new Blob([Uint8Array.from(buffer)], { type: `image/${format}` }),
      `question.${format}`,
    );
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloud}/image/upload`,
      {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25_000),
      },
    );
    if (!response.ok) {
      if (response.status === 400)
        throw new BadRequestException('The image could not be decoded');
      throw new ServiceUnavailableException(
        'Quiz image upload could not be completed',
      );
    }
    try {
      const asset = (await response.json()) as CloudinaryImage;
      const originalContentType = `image/${asset.format === 'jpg' ? 'jpeg' : asset.format}`;
      if (
        asset.public_id !== publicId ||
        asset.type !== 'authenticated' ||
        asset.resource_type !== 'image' ||
        !QUIZ_IMAGE_MIME_TYPES.some(
          (contentType) => contentType === originalContentType,
        ) ||
        !asset.width ||
        !asset.height ||
        !asset.bytes ||
        !asset.version
      )
        throw new ServiceUnavailableException(
          'The uploaded image could not be verified',
        );
      const eager = asset.eager?.[0];
      let deliveryPath = this.signDeliveryPath(
        cloud,
        secret,
        `v${asset.version}/${publicId}.${asset.format}`,
      );
      let contentType = originalContentType;
      if (eager?.secure_url) {
        const url = new URL(eager.secure_url);
        const prefix = `/${cloud}/image/authenticated/`;
        if (
          url.origin === 'https://res.cloudinary.com' &&
          url.pathname.startsWith(prefix) &&
          /^s--[\w-]+--\//.test(url.pathname.slice(prefix.length)) &&
          url.pathname.endsWith(`/${publicId}.webp`)
        ) {
          deliveryPath = url.pathname;
          contentType = 'image/webp';
        }
      }
      await this.images.create({
        _id: id,
        courseId,
        uploadedBy: userId,
        publicId,
        deliveryPath,
        contentType,
        width:
          contentType === 'image/webp' && eager?.width
            ? eager.width
            : asset.width,
        height:
          contentType === 'image/webp' && eager?.height
            ? eager.height
            : asset.height,
        bytes: asset.bytes,
        contentDigest: quizImageDigest(buffer),
      });
      return { imageId: String(id) };
    } catch (error) {
      await this.destroy(publicId).catch(() => undefined);
      throw error;
    }
  }

  private signDeliveryPath(cloud: string, secret: string, path: string) {
    const signature = createHash('sha1')
      .update(path + secret)
      .digest('base64url')
      .slice(0, 8);
    return `/${cloud}/image/authenticated/s--${signature}--/${path}`;
  }

  async retain(courseId: string, ids: string[], session?: ClientSession) {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    if (unique.some((id) => !Types.ObjectId.isValid(id)))
      throw new BadRequestException('Invalid image reference');
    const result = await this.images.updateMany(
      { _id: { $in: unique }, courseId, deleting: false },
      { $set: { retained: true } },
      { session },
    );
    if (result.matchedCount !== unique.length)
      throw new BadRequestException(
        'Question images must belong to the quiz course',
      );
  }

  async fingerprints(courseId: string, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const images = await this.images
      .find({
        _id: { $in: [...new Set(ids)] },
        courseId,
        deleting: false,
      })
      .select('contentDigest deliveryPath publicId bytes')
      .lean();
    const result = new Map<string, string>();
    for (const item of images) {
      const id = String(item._id);
      let digest = item.contentDigest;
      if (!digest) {
        digest = await this.readOriginalDigest(item).catch(() => undefined);
        if (digest) {
          await this.images.updateOne(
            {
              _id: item._id,
              courseId,
              deleting: false,
              contentDigest: { $exists: false },
            },
            { $set: { contentDigest: digest } },
          );
        }
      }
      if (digest) result.set(id, digest);
    }
    return result;
  }

  private async readOriginalDigest(
    image: Pick<QuizImage, 'publicId' | 'deliveryPath' | 'bytes'>,
  ) {
    const version = image.deliveryPath.match(/\/v(\d+)\//)?.[1];
    if (
      !version ||
      image.bytes > MAX_QUIZ_IMAGE_BYTES ||
      !/^quiz_questions\/[\da-f]{24}\/[\da-f]{24}$/i.test(image.publicId)
    )
      return undefined;
    const { cloud, secret } = this.credentials();
    const url = `https://res.cloudinary.com${this.signDeliveryPath(cloud, secret, `v${version}/${image.publicId}`)}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5_000),
      redirect: 'error',
    });
    if (!response.ok || !response.body) return undefined;
    const reader = response.body.getReader();
    const hash = createHash('sha256');
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_QUIZ_IMAGE_BYTES) return undefined;
        hash.update(value);
      }
      return size === image.bytes ? `sha256:${hash.digest('hex')}` : undefined;
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  async open(courseId: string, imageId: string) {
    if (!Types.ObjectId.isValid(imageId))
      throw new NotFoundException('Image not found');
    const image = await this.images
      .findOne({ _id: imageId, courseId, deleting: false })
      .lean();
    if (!image) throw new NotFoundException('Image not found');
    const response = await fetch(
      `https://res.cloudinary.com${image.deliveryPath}`,
      {
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      },
    );
    if (!response.ok || !response.body)
      throw new ServiceUnavailableException('Quiz image is unavailable');
    return { contentType: image.contentType, stream: response.body };
  }

  private async destroy(publicId: string) {
    const { cloud, key, secret } = this.credentials();
    const body = this.signedForm(
      {
        public_id: publicId,
        type: 'authenticated',
        invalidate: 'true',
        timestamp: String(Math.floor(Date.now() / 1000)),
      },
      key,
      secret,
    );
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloud}/image/destroy`,
      {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(10_000),
      },
    );
    const result = response.ok
      ? ((await response.json()) as { result?: string })
      : {};
    if (result.result !== 'ok' && result.result !== 'not found') {
      throw new ServiceUnavailableException(
        'Quiz image cleanup is unavailable',
      );
    }
  }

  async cleanupUnattached() {
    const images = await this.images
      .find({
        retained: false,
        createdAt: { $lt: new Date(Date.now() - 7 * 86_400_000) },
      })
      .sort('createdAt')
      .limit(10)
      .select('_id')
      .lean();
    for (const item of images) {
      const image = await this.images
        .findOneAndUpdate(
          { _id: item._id, retained: false },
          { $set: { deleting: true } },
          { new: true },
        )
        .lean();
      if (!image) continue;
      await this.destroy(image.publicId);
      await this.images.deleteOne({
        _id: image._id,
        retained: false,
        deleting: true,
      });
    }
  }
}
