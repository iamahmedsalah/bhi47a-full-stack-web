'use client';

import { ShieldAlert } from 'lucide-react';
import { useId } from 'react';

export function QuizResumeSetting({ allowResume, onChange, isAr }: {
  allowResume: boolean; onChange: (value: boolean) => void; isAr: boolean;
}) {
  const id = useId();
  return <div className="rounded-xl border border-border/80 bg-secondary/20 p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className={`size-4 shrink-0 ${allowResume ? 'text-primary' : 'text-amber-500'}`} aria-hidden="true" />
          <span id={`${id}-label`} className="text-sm font-semibold">
            {isAr ? 'السماح للطلاب بالاستئناف' : 'Allow students to resume'}
          </span>
        </div>
        <p id={`${id}-description`} className="text-xs leading-relaxed text-muted-foreground">
          <strong className={allowResume ? 'text-primary' : 'text-amber-600 dark:text-amber-400'}>
            {allowResume ? (isAr ? 'الوضع المرن' : 'Flexible mode') : (isAr ? 'الوضع المشدد' : 'Strict mode')}
          </strong>
          {' · '}
          {allowResume
            ? (isAr ? 'الطالب يقدر يرجع لإجاباته المحفوظة ويكمل بالوقت المتبقي بعد الانقطاع أو تحديث الصفحة.' : 'Students can return to their saved answers and use the remaining time after a disconnect or refresh.')
            : (isAr ? 'فيه مهلة ٦ ثوانٍ عند إخفاء الصفحة. أول مغادرة مسجّلة يظهر بعدها تحذير، وتكرارها ينهي المحاولة ويسلّم الإجابات.' : 'Hiding the page has a six-second grace period. The first recorded exit triggers a warning. A repeated exit ends the attempt and submits the answers.')}
        </p>
      </div>
      <button type="button" role="switch" aria-checked={allowResume} aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${allowResume ? 'bg-primary' : 'bg-muted-foreground/30'}`}
        onClick={() => onChange(!allowResume)}>
        <span className={`pointer-events-none size-5 rounded-full bg-white shadow transition-transform ${allowResume ? 'translate-x-5 rtl:-translate-x-5' : ''}`} />
      </button>
    </div>
  </div>;
}
