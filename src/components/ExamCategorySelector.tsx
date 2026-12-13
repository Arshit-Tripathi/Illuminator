import type { Test, TestCategory } from '@/types';
import { getTestExamCategory } from '@/lib/api';
import { cn } from '@/lib/utils';

const CATEGORIES: { value: TestCategory; label: string }[] = [
  { value: 'mains', label: 'JEE Mains' },
  { value: 'advanced', label: 'JEE Advanced' },
  { value: 'all', label: 'All Tests' },
];

export function ExamCategorySelector({
  tests,
  value,
  onChange,
}: {
  tests: Test[];
  value: TestCategory;
  onChange: (category: TestCategory) => void;
}) {
  const counts: Record<TestCategory, number> = {
    mains: 0,
    advanced: 0,
    all: tests.length,
  };
  tests.forEach(test => {
    const category = getTestExamCategory(test);
    if (category === 'mains' || category === 'advanced') counts[category]++;
  });

  return (
    <div
      className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-slate-700/60 bg-slate-950/50 p-1"
      role="group"
      aria-label="Filter tests by exam"
    >
      {CATEGORIES.map(category => (
        <button
          key={category.value}
          type="button"
          aria-pressed={value === category.value}
          onClick={() => onChange(category.value)}
          className={cn(
            'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm',
            value === category.value
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-950/40'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200',
          )}
        >
          {category.label}
          <span className={cn(
            'ml-1.5 tabular-nums',
            value === category.value ? 'text-blue-100' : 'text-slate-600',
          )}>
            {counts[category.value]}
          </span>
        </button>
      ))}
    </div>
  );
}
