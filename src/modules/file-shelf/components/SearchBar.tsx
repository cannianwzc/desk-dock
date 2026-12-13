import { LayoutGrid, List, Search, X } from 'lucide-react';
import { memo } from 'react';

import type { ShelfViewMode } from '../types';

interface SearchBarProps {
  value: string;
  viewMode: ShelfViewMode;
  onChange: (value: string) => void;
  onViewModeChange: (mode: ShelfViewMode) => void;
}

export const SearchBar = memo(function SearchBar({
  value,
  viewMode,
  onChange,
  onViewModeChange,
}: SearchBarProps) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex flex-1 items-center">
        <Search
          className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
          style={{ color: 'var(--text-muted)' }}
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="搜索文件或路径…"
          className="w-full rounded-xl py-1.5 pr-7 pl-8 text-xs transition-colors focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            title="清空搜索"
            className="fluent-icon-btn absolute right-1.5 rounded-md p-0.5"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>

      <div
        className="flex shrink-0 items-center rounded-xl p-0.5"
        style={{ background: 'var(--surface-subtle)' }}
      >
        <button
          type="button"
          title="网格视图"
          onClick={() => onViewModeChange('grid')}
          className="fluent-pill cursor-pointer rounded-lg p-1.5"
          style={
            viewMode === 'grid'
              ? {
                  background: 'var(--surface-card-hover)',
                  color: 'var(--accent)',
                  boxShadow: 'var(--shadow-card)',
                }
              : { color: 'var(--text-muted)' }
          }
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="列表视图"
          onClick={() => onViewModeChange('list')}
          className="fluent-pill cursor-pointer rounded-lg p-1.5"
          style={
            viewMode === 'list'
              ? {
                  background: 'var(--surface-card-hover)',
                  color: 'var(--accent)',
                  boxShadow: 'var(--shadow-card)',
                }
              : { color: 'var(--text-muted)' }
          }
        >
          <List className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
});
