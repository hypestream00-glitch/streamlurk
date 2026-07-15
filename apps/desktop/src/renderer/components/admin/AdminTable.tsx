import type { ReactNode } from 'react';

interface AdminTableProps {
  columns: string[];
  children: ReactNode;
}

export function AdminTable({ columns, children }: AdminTableProps): JSX.Element {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs uppercase tracking-wide text-neutral-500">
            {columns.map((column) => (
              <th key={column} className="px-4 py-3 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

export const tdClass = 'px-4 py-3 text-neutral-300';



