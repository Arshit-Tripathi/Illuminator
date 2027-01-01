import { useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { Button, Spinner } from '@/components/exports';
import type { SyncSource, SyncSources } from '@/lib/api';

const LIST_KEY = 'illuminatorBatches';

export function cachedSources(): SyncSource[] {
  try { return JSON.parse(localStorage.getItem(LIST_KEY) || '[]'); } catch { return []; }
}

// Drop-down with a tick box per batch. The list is fetched from PW once and then
// remembered; "Refresh list" fetches it again.
export function BatchMenu({ load, selected, onApply, disabled }: {
  load: () => Promise<SyncSources>;
  selected: string[];
  onApply: (sources: SyncSource[]) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<SyncSource[]>(cachedSources);
  const [draft, setDraft] = useState<string[]>(selected);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await load();
      setSources(result.sources);
      localStorage.setItem(LIST_KEY, JSON.stringify(result.sources));
      if (result.sources.length === 0) setError(result.warnings[0] || 'PW did not list any batches.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not list your batches');
    } finally {
      setLoading(false);
    }
  };

  const toggleOpen = () => {
    if (!open) {
      setDraft(selected);
      if (sources.length === 0 && !loading) void refresh();
    }
    setOpen(!open);
  };

  const apply = (ids: string[]) => {
    setOpen(false);
    onApply(sources.filter(source => ids.includes(source.id)));
  };

  const label = selected.length === 0
    ? 'None selected'
    : selected.length === 1
      ? sources.find(source => source.id === selected[0])?.name ?? '1 batch'
      : `${selected.length} batches`;
  const shown = sources.filter(source => source.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        className="flex max-w-xs items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-800 px-3 py-1.5 text-sm text-slate-100 hover:border-blue-500/50"
      >
        <span className="truncate">Batches: {label}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="absolute left-0 z-40 mt-1 w-80 rounded-xl border border-slate-700 bg-slate-800 p-3 shadow-2xl">
          <div className="flex items-center gap-2 mb-2">
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search batches…"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
            />
            <button type="button" onClick={refresh} disabled={loading} title="Refresh list from PW" aria-label="Refresh list from PW" className="p-1.5 text-slate-400 hover:text-slate-200">
              {loading ? <Spinner size={14} /> : <RefreshCw size={14} />}
            </button>
          </div>
          {error && <p className="text-xs text-red-400 mb-2">{error}</p>}
          <div className="max-h-64 overflow-y-auto">
            {shown.map(source => (
              <label key={source.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-200 hover:bg-slate-700/40">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={draft.includes(source.id)}
                  onChange={() => setDraft(ids => ids.includes(source.id) ? ids.filter(id => id !== source.id) : [...ids, source.id])}
                />
                <span>{source.name}</span>
              </label>
            ))}
            {!loading && shown.length === 0 && <p className="text-xs text-slate-500 py-3 text-center">No batches to show.</p>}
          </div>
          <div className="mt-2 flex justify-between gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setDraft([]); apply([]); }} disabled={disabled || selected.length === 0}>Clear</Button>
            <Button size="sm" onClick={() => apply(draft)} disabled={disabled || draft.length === 0}>
              Show selected ({draft.length})
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
