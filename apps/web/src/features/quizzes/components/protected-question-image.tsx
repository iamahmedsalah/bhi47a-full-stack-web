'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';

export function ProtectedQuestionImage({ path, isAr }: { path: string; isAr: boolean }) {
  const [loaded, setLoaded] = useState<{ path: string; url?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void api.get<Blob>(path, { responseType: 'blob', signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(data as unknown as Blob);
      setLoaded({ path, url });
    }).catch(() => {
      if (!controller.signal.aborted) setLoaded({ path });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  if (loaded?.path !== path) {
    return <p className="text-xs text-muted-foreground" role="status">{isAr ? 'جاري تحميل الصورة…' : 'Loading image…'}</p>;
  }
  if (!loaded.url) {
    return <p className="text-xs text-muted-foreground" role="status">{isAr ? 'الصورة غير متاحة.' : 'Image unavailable.'}</p>;
  }
  // The Blob comes from an authenticated request and is revoked when the question closes.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={loaded.url} alt={isAr ? 'الشكل المرفق بالسؤال' : 'Figure accompanying the question'} className="max-h-96 max-w-full w-auto rounded-lg object-contain" />;
}
