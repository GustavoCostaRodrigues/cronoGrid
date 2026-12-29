import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface SkeletonBlockProps {
  width?: string | number;
  height?: number;
  subtle?: boolean;
}

export function SkeletonBlock({ width = '100%', height = 14, subtle = false }: SkeletonBlockProps) {
  return (
    <div
      className={`skeleton-block ${subtle ? 'skeleton-block--subtle' : ''}`}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export function TableSkeleton({ rows = 4, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="swiss-table-skeleton" aria-busy="true" aria-label="Carregando dados">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} className="swiss-table-skeleton__row">
          {Array.from({ length: cols }).map((__, cIdx) => (
            <SkeletonBlock
              key={cIdx}
              width={cIdx === 0 ? '65%' : '45%'}
              height={13}
              subtle={cIdx > 0}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
}

export function PaginationBar({
  totalItems,
  page,
  pageSize,
  onPageChange,
  itemLabel = 'registros',
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="swiss-pagination">
      <span className="swiss-pagination__summary">
        Exibindo{' '}
        <span className="mono">
          {start}–{end}
        </span>{' '}
        de <span className="mono">{totalItems}</span> {itemLabel}
      </span>

      <div className="swiss-pagination__controls">
        <button
          type="button"
          className="swiss-page-btn"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Página anterior"
        >
          <ChevronLeft size={14} />
        </button>

        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
          <button
            key={p}
            type="button"
            className={`swiss-page-btn mono ${p === safePage ? 'is-active' : ''}`}
            onClick={() => onPageChange(p)}
          >
            {p}
          </button>
        ))}

        <button
          type="button"
          className="swiss-page-btn"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Próxima página"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (val: T) => void;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div className="swiss-segmented" role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={opt.value === value}
          className={`swiss-segmented__item ${opt.value === value ? 'is-active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

interface StatusBadgeProps {
  variant: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  dot?: boolean;
  children: React.ReactNode;
}

export function StatusBadge({ variant, dot = false, children }: StatusBadgeProps) {
  return (
    <span className={`swiss-badge swiss-badge--${variant}`}>
      {dot && <span className={`swiss-badge__dot swiss-badge__dot--${variant}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function AccordionSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="swiss-accordion" aria-busy="true" aria-label="Carregando lista">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="swiss-accordion__skeleton-row">
          <SkeletonBlock width={14} height={14} subtle />
          <SkeletonBlock width="38%" height={14} />
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
            <SkeletonBlock width={72} height={20} subtle />
            <SkeletonBlock width={54} height={20} subtle />
          </div>
        </div>
      ))}
    </div>
  );
}

interface AccordionItemProps {
  id: string;
  isOpen: boolean;
  onToggle: (id: string) => void;
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}

export function AccordionItem({
  id,
  isOpen,
  onToggle,
  leading,
  title,
  subtitle,
  trailing,
  children,
}: AccordionItemProps) {
  return (
    <div className={`swiss-accordion__item ${isOpen ? 'is-open' : ''}`}>
      <button
        type="button"
        className="swiss-accordion__trigger"
        onClick={() => onToggle(id)}
        aria-expanded={isOpen}
        aria-controls={`acc-panel-${id}`}
      >
        <span className="swiss-accordion__chevron" aria-hidden="true">
          <ChevronRight size={15} />
        </span>

        {leading && <span className="swiss-accordion__leading">{leading}</span>}

        <div className="swiss-accordion__headline">
          <span className="swiss-accordion__title">{title}</span>
          {subtitle && <span className="swiss-accordion__subtitle">{subtitle}</span>}
        </div>

        {trailing && <div className="swiss-accordion__trailing">{trailing}</div>}
      </button>

      {isOpen && (
        <div id={`acc-panel-${id}`} className="swiss-accordion__panel">
          {children}
        </div>
      )}
    </div>
  );
}

export function useAccordionState(allowMultiple = false) {
  const [openIds, setOpenIds] = useState<string[]>([]);

  function toggle(id: string) {
    setOpenIds((prev) => {
      const exists = prev.includes(id);
      if (exists) return prev.filter((item) => item !== id);
      return allowMultiple ? [...prev, id] : [id];
    });
  }

  function isOpen(id: string) {
    return openIds.includes(id);
  }

  return { isOpen, toggle };
}
