import { useEffect, useMemo, useState } from 'react';
import { taskApi } from './taskApi.js';

const initialQuery = () => ({ search: '', status: '', priority: '', assigneeId: '', cursors: [] });

/** One server page at a time; never reads or writes localStorage task records. */
export function useTaskList() {
  const [query, setQuery] = useState(initialQuery);
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [knownAssignees, setKnownAssignees] = useState({});

  useEffect(() => {
    const timer = setTimeout(() => {
      const value = search.trim();
      setQuery(previous => previous.search === value ? previous : { ...previous, search: value, cursors: [] });
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const { cursors, ...filters } = query;
    taskApi.listTasks({ ...filters, limit: 20, beforeId: cursors.at(-1) }, { signal: controller.signal })
      .then(page => {
        if (!active) return;
        setResult({ query, refresh, page, error: null });
        setKnownAssignees(previous => ({ ...previous,
          ...Object.fromEntries(page.tasks.flatMap(task => task.assignees.map(person => [person.id, person]))),
        }));
      })
      .catch(error => {
        if (active && error?.name !== 'AbortError') setResult({ query, refresh, page: null, error });
      });
    return () => { active = false; controller.abort(); };
  }, [query, refresh]);

  // Clear rows immediately when a query changes, before its effect begins.
  const current = result?.query === query && result.refresh === refresh ? result : null;
  const loading = current === null;
  const assignees = useMemo(() => Object.values(knownAssignees)
    .sort((left, right) => left.name.localeCompare(right.name)), [knownAssignees]);

  function updateFilter(field, value) {
    setQuery(previous => previous[field] === value ? previous : { ...previous, [field]: value, cursors: [] });
  }
  function changePage(next) {
    if (loading || current.error) return;
    if (next && !current.page.pagination.hasMore) return;
    if (!next && query.cursors.length === 0) return;
    setQuery(previous => previous !== query ? previous : { ...previous, cursors: next
      ? [...previous.cursors, current.page.pagination.nextBeforeId] : previous.cursors.slice(0, -1) });
  }
  function reload() {
    if (loading) return;
    if (query.cursors.length) setQuery(previous => ({ ...previous, cursors: [] }));
    else setRefresh(previous => previous + 1);
  }
  function resetFilters() { setSearch(''); setQuery(initialQuery()); }
  function refreshAfterMutation() {
    // Use the latest filters even if the user changed them while a write was in flight.
    setQuery(previous => ({ ...previous, cursors: [] }));
    setRefresh(previous => previous + 1);
  }

  return { query, search, setSearch, updateFilter, assignees, loading,
    tasks: current?.page?.tasks ?? [], pagination: current?.page?.pagination,
    error: current?.error, pageNumber: query.cursors.length + 1,
    nextPage: () => changePage(true), previousPage: () => changePage(false), reload, resetFilters, refreshAfterMutation };
}
