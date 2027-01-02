import { useEffect, useState } from 'react';
import { roomApi } from './roomApi.js';

const initial = kind => kind === 'rooms' ? { status: '', cursors: [] } : { period: 'upcoming', status: '', roomId: '', cursors: [] };

/** Independent room/schedule pages; aborted or stale queries never replace current rows. */
export function useRoomPage(kind) {
  const [query, setQuery] = useState(() => initial(kind));
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [knownRooms, setKnownRooms] = useState({});
  const cursorName = kind === 'rooms' ? 'afterId' : 'cursor';
  const nextName = kind === 'rooms' ? 'nextAfterId' : 'nextCursor';
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const { cursors, ...filters } = query;
    roomApi[kind === 'rooms' ? 'listRooms' : 'listBookings']({ ...filters, limit: 20, [cursorName]: cursors.at(-1) }, { signal: controller.signal })
      .then(page => {
        if (!active) return;
        setResult({ query, refresh, page });
        setKnownRooms(previous => ({ ...previous, ...Object.fromEntries(page[kind].flatMap(row => kind === 'rooms'
          ? [[row.id, { id: row.id, name: row.name }]] : row.roomId === null ? [] : [[row.roomId, { id: row.roomId, name: row.roomName }]])) }));
      }).catch(error => { if (active && error?.name !== 'AbortError') setResult({ query, refresh, error }); });
    return () => { active = false; controller.abort(); };
  }, [kind, cursorName, query, refresh]);
  const current = result?.query === query && result.refresh === refresh ? result : null;
  const loading = current === null;
  function changePage(next) {
    if (loading || current.error || (next && !current.page.pagination.hasMore) || (!next && !query.cursors.length)) return;
    setQuery(previous => previous !== query ? previous : { ...previous, cursors: next
      ? [...previous.cursors, current.page.pagination[nextName]] : previous.cursors.slice(0, -1) });
  }
  return { query, loading, error: current?.error, records: current?.page?.[kind] ?? [], pagination: current?.page?.pagination,
    knownRooms: Object.values(knownRooms), pageNumber: query.cursors.length + 1,
    nextPage: () => changePage(true), previousPage: () => changePage(false),
    updateFilter(field, value) { setQuery(previous => previous[field] === value ? previous : { ...previous, [field]: value, cursors: [] }); },
    reload() { setQuery(previous => ({ ...previous, cursors: [] })); setRefresh(previous => previous + 1); },
    resetFilters() { setQuery(initial(kind)); } };
}

export function useAvailableRooms() {
  const [afterId, setAfterId] = useState(undefined);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    roomApi.listRooms({ status: 'available', limit: 50, afterId }, { signal: controller.signal })
      .then(page => { if (active) setResult(previous => ({ afterId, refresh, rooms: afterId ? [...(previous?.rooms ?? []), ...page.rooms] : page.rooms, pagination: page.pagination })); })
      .catch(error => { if (active && error?.name !== 'AbortError') setResult(previous => ({ afterId, refresh, rooms: previous?.rooms ?? [], error })); });
    return () => { active = false; controller.abort(); };
  }, [afterId, refresh]);
  const current = result?.afterId === afterId && result?.refresh === refresh ? result : null;
  const loading = current === null;
  return { rooms: result?.rooms ?? [], loading, error: current?.error, hasMore: !loading && !current?.error && current?.pagination?.hasMore,
    loadMore() { if (!loading && current?.pagination?.hasMore) setAfterId(current.pagination.nextAfterId); },
    reload() { setAfterId(undefined); setRefresh(previous => previous + 1); } };
}
