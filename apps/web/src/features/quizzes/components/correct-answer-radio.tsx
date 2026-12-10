import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export function CorrectAnswerRadio({
  id, name, checked, onChange, label, describedBy, invalid,
}: {
  id?: string;
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  return (
    <span className="relative inline-grid size-9 shrink-0 place-items-center">
      <input
        id={id}
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        aria-label={label}
        aria-describedby={describedBy}
        className="peer absolute inset-0 size-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none grid size-7 place-items-center rounded-squircle border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background',
          checked ? 'border-primary bg-primary text-primary-foreground' : 'bg-background',
          !checked && (invalid ? 'border-destructive' : 'border-input peer-hover:border-primary'),
        )}
      >
        {checked && <Check className="size-4" />}
      </span>
    </span>
  );
}
