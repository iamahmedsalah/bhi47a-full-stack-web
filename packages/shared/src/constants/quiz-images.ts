export const MAX_QUIZ_IMAGE_BYTES = 5 * 1024 * 1024;

export const QUIZ_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
] as const;

export type QuizImageMimeType = (typeof QUIZ_IMAGE_MIME_TYPES)[number];

export const QUIZ_IMAGE_EXTENSIONS = [
  'jpg', 'jpeg', 'jpe', 'png', 'webp', 'gif', 'bmp', 'avif',
] as const;
