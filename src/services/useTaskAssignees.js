import { useEffect, useState } from 'react';
import { taskApi } from './taskApi.js';

/** Only fetches when the management form is mounted. No browser roster is used. */
export function useTaskAssignees() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', afterId: undefined });
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const value = search.trim();
      setQuery(previous => previous.search === value ? previous : { search: value, afterId: undefined });
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    taskApi.listAssignees(query, { signal: controller.signal }).then(page => {
      if (!active) return;
      setResult(previous => ({ query, retry, error: null, pagination: page.pagination,
        people: query.afterId && previous?.query.search === query.search
          ? [...previous.people, ...page.assignees] : page.assignees,
      }));
    }).catch(error => {
      if (active && error?.name !== 'AbortError') setResult(previous => ({ query, retry, error,
        people: previous?.query.search === query.search ? previous.people : [], pagination: null }));
    });
    return () => { active = false; controller.abort(); };
  }, [query, retry]);

  const searching = search.trim() !== query.search;
  const current = result?.query === query && result.retry === retry ? result : null;
  const people = !searching && result?.query.search === query.search ? result.people : [];
  const loading = searching || current === null;
  return { search, setSearch, people, loading, error: current?.error,
    hasMore: !loading && !current?.error && current?.pagination?.hasMore === true,
    loadMore() {
      if (!loading && current?.pagination?.hasMore) setQuery(previous => previous !== query ? previous
        : { ...previous, afterId: current.pagination.nextAfterId });
    },
    reload() {
      setQuery({ search: search.trim(), afterId: undefined });
      setRetry(previous => previous + 1);
    },
  };
}
