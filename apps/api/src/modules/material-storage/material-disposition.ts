import { extname } from 'node:path';
import { toUSVString } from 'node:util';

export function materialDisposition(
  name: string | null | undefined,
  inline: boolean,
): string {
  const filename =
    (name ?? '')
      .split(/[/\\]/)
      .pop()
      ?.replace(/\p{Cc}/gu, '')
      .trim() || 'material';
  const extension = extname(filename);
  const fallback = /^[.][a-z\d]{1,12}$/i.test(extension)
    ? `material${extension.toLowerCase()}`
    : 'material';
  const encoded = encodeURIComponent(toUSVString(filename)).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
