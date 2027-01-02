import { useEffect, useState } from 'react';
import { leaveApi } from './leaveApi.js';

const initialQuery = () => ({ status: '', type: '', cursors: [] });

export function useLeaveList() {
  const [query, setQuery] = useState(initialQuery);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [types, setTypes] = useState([]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const { cursors, ...filters } = query;
    leaveApi.listLeaves({ ...filters, limit: 20, beforeId: cursors.at(-1) }, { signal: controller.signal })
      .then(page => {
        if (!active) return;
        setResult({ query, refresh, page });
        setTypes(previous => [...new Set([...previous, ...page.leaves.map(leave => leave.type)])]);
      }).catch(error => { if (active && error?.name !== 'AbortError') setResult({ query, refresh, error }); });
    return () => { active = false; controller.abort(); };
  }, [query, refresh]);
  const current = result?.query === query && result.refresh === refresh ? result : null;
  const loading = current === null;
  function changePage(next) {
    if (loading || current.error || (next && !current.page.pagination.hasMore) || (!next && !query.cursors.length)) return;
    setQuery(previous => previous !== query ? previous : { ...previous, cursors: next
      ? [...previous.cursors, current.page.pagination.nextBeforeId] : previous.cursors.slice(0, -1) });
  }
  function reload() {
    setQuery(previous => ({ ...previous, cursors: [] }));
    setRefresh(previous => previous + 1);
  }
  return { query, loading, types, error: current?.error, leaves: current?.page?.leaves ?? [], pagination: current?.page?.pagination,
    pageNumber: query.cursors.length + 1, reload, nextPage: () => changePage(true), previousPage: () => changePage(false),
    updateFilter(field, value) { setQuery(previous => previous[field] === value ? previous : { ...previous, [field]: value, cursors: [] }); },
    resetFilters() { setQuery(initialQuery()); } };
}

export function useLeaveBalances(year, userId) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    leaveApi.getMyBalances(year, { expectedUserId: userId, signal: controller.signal })
      .then(summary => { if (active) setResult({ year, userId, refresh, summary }); })
      .catch(error => { if (active && error?.name !== 'AbortError') setResult({ year, userId, refresh, error }); });
    return () => { active = false; controller.abort(); };
  }, [year, userId, refresh]);
  const current = result?.year === year && result.userId === userId && result.refresh === refresh ? result : null;
  return { loading: current === null, error: current?.error, summary: current?.summary,
    reload() { setRefresh(previous => previous + 1); } };
}
