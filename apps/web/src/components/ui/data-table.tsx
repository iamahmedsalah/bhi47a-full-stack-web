import { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface DataTableColumn<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
}

export function DataTable<T extends { _id?: string }>({
  rows,
  columns,
  getRowKey,
  rowClassName,
  mobileCards = false,
}: {
  rows: T[];
  columns: DataTableColumn<T>[];
  getRowKey?: (row: T, index: number) => string;
  rowClassName?: (row: T) => string | undefined;
  mobileCards?: boolean;
}) {
  const identityKey = columns.find((column) => !['select', 'selection', 'actions'].includes(column.key))?.key;

  return (
    <div className="min-w-0 max-w-full overflow-x-auto overscroll-x-contain">
      <table role={mobileCards ? 'table' : undefined} className={cn('w-full border-collapse text-start', mobileCards && 'admin-record-table')}>
        <thead role={mobileCards ? 'rowgroup' : undefined}>
          <tr role={mobileCards ? 'row' : undefined} className="border-b border-border bg-surface/50 text-sm font-medium text-muted">
            {columns.map((column) => (
              <th key={column.key} scope="col" role={mobileCards ? 'columnheader' : undefined} data-column={mobileCards && ['select', 'selection'].includes(column.key) ? 'selection' : undefined} className={cn('p-4 text-start', column.className)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role={mobileCards ? 'rowgroup' : undefined} className="divide-y divide-border/60">
          {rows.map((row, index) => (
            <tr
              key={getRowKey ? getRowKey(row, index) : row._id || index}
              role={mobileCards ? 'row' : undefined}
              className={cn('text-sm text-foreground transition-colors hover:bg-surface/30', rowClassName?.(row))}
            >
              {columns.map((column) => {
                const selection = ['select', 'selection'].includes(column.key);
                const kind = selection ? 'selection'
                  : column.key === 'actions' ? 'actions'
                    : column.key === identityKey ? 'identity' : 'field';
                return (
                  <td
                    key={column.key}
                    role={mobileCards ? 'cell' : undefined}
                    data-column={mobileCards && selection ? 'selection' : undefined}
                    data-record-cell={mobileCards ? kind : undefined}
                    data-record-label={mobileCards && kind === 'field' && typeof column.header === 'string' ? column.header : undefined}
                    className={cn('p-4', column.className)}
                  >
                    {column.cell(row)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
