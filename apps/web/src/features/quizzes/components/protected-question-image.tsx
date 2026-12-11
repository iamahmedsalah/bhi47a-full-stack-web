'use client';

import { useEffect, useRef, useState } from 'react';
import { ImageOff, Maximize2, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import { QUIZ_IMAGE_MIME_TYPES } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { QuizRetryState } from './quiz-retry-state';
import { QUIZ_DISMISS_CLASS } from './quiz-action-styles';

const FIT = 100;
const MAX_ZOOM = 300;
const ZOOM_STEP = 50;

function ImageZoom({ src, description, isAr }: { src: string; description: string; isAr: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(FIT);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const ready = natural.width > 0 && size.width > 0 && size.height > 0;
  const scale = ready ? Math.min(size.width / natural.width, size.height / natural.height) * zoom / FIT : 1;
  const zoomOut = isAr ? 'تصغير الصورة' : 'Zoom out';
  const zoomIn = isAr ? 'تكبير الصورة' : 'Zoom in';
  const fitImage = isAr ? 'ملاءمة الصورة' : 'Fit image';

  return <>
    <DialogBody className="flex min-h-0 flex-1 overflow-hidden p-2 sm:p-4">
      <div ref={viewport} dir="ltr" role="region" tabIndex={0}
        aria-label={isAr ? 'عرض الصورة. اسحب للتنقّل بعد التكبير.' : 'Image viewer. Swipe or scroll to pan after zooming.'}
        className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg bg-background/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <div className="grid min-h-full w-max min-w-full place-items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={description} draggable={false}
            onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            className="block max-w-none select-none"
            style={ready ? { width: Math.floor(natural.width * scale), height: Math.floor(natural.height * scale) } : { width: 1, height: 1, opacity: 0 }} />
        </div>
      </div>
    </DialogBody>
    <DialogFooter className="flex-row justify-center gap-2 rtl:sm:justify-center">
      <Button type="button" variant="outline" size="icon" className="size-11" aria-label={zoomOut} title={zoomOut}
        disabled={!ready || zoom <= FIT} onClick={() => setZoom((value) => Math.max(FIT, value - ZOOM_STEP))}>
        <ZoomOut className="size-5!" aria-hidden="true" />
      </Button>
      <output aria-live="polite" dir="ltr" className="min-w-12 text-center text-sm tabular-nums">{zoom}%</output>
      <Button type="button" variant="outline" size="icon" className="size-11" aria-label={zoomIn} title={zoomIn}
        disabled={!ready || zoom >= MAX_ZOOM} onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}>
        <ZoomIn className="size-5!" aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={!ready || zoom === FIT}
        onClick={() => { setZoom(FIT); viewport.current?.scrollTo(0, 0); }}>
        <Scan className="size-4" aria-hidden="true" />{fitImage}
      </Button>
    </DialogFooter>
  </>;
}

export function ProtectedQuestionImage({ path, isAr, alt, compact = false, className }: {
  path: string; isAr: boolean; alt?: string; compact?: boolean; className?: string;
}) {
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ path: string; retry: number; url?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void api.get<Blob>(path, { responseType: 'blob', signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      const blob = data as unknown as Blob;
      if (!(blob instanceof Blob) || !QUIZ_IMAGE_MIME_TYPES.some((contentType) => contentType === blob.type) || !blob.size) {
        setLoaded({ path, retry });
        return;
      }
      url = URL.createObjectURL(blob);
      setLoaded({ path, retry, url });
    }).catch(() => {
      if (!controller.signal.aborted) setLoaded({ path, retry });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, retry]);
  if (loaded?.path !== path || loaded.retry !== retry) {
    return <p className="text-xs text-muted-foreground" role="status">{isAr ? 'جاري تحميل الصورة…' : 'Loading image…'}</p>;
  }
  if (!loaded.url) {
    return <QuizRetryState isAr={isAr} message={isAr ? 'الصورة غير متاحة.' : 'Image unavailable.'}
      onRetry={() => setRetry((value) => value + 1)} icon={ImageOff} compact />;
  }
  const description = alt ?? (isAr ? 'الشكل المرفق بالسؤال' : 'Figure accompanying the question');
  // eslint-disable-next-line @next/next/no-img-element
  const thumbnail = <img src={loaded.url} alt={description}
    onError={() => setLoaded({ path, retry })}
    className={`w-auto max-w-full rounded-lg object-contain ${compact ? 'max-h-32' : 'max-h-72'}`} />;

  const previewLabel = isAr ? 'معاينة الصورة' : 'Preview image';
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={`${previewLabel} · ${description}`}
          className={cn('relative grid min-h-14 w-full cursor-zoom-in place-items-center rounded-lg border border-border/60 bg-background/55 p-2 focus-visible:ring-2 focus-visible:ring-ring', className)}>
          {thumbnail}
          <span className="absolute end-2 bottom-2 grid size-9 place-items-center rounded-lg border border-border/70 bg-background/90 text-primary shadow-sm" aria-hidden="true">
            <Maximize2 className="size-4" />
          </span>
        </button>
      </DialogTrigger>
      <DialogContent flush dir={isAr ? 'rtl' : 'ltr'} className="h-[min(90dvh,42rem)] max-w-3xl" closeButtonClassName={QUIZ_DISMISS_CLASS}>
        <DialogHeader>
          <DialogTitle>{previewLabel}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ImageZoom src={loaded.url} description={description} isAr={isAr} />
      </DialogContent>
    </Dialog>
  );
}
