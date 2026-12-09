import { useMemo, useState } from 'react';

export type ListFilter = 'all' | 'toEdit';

function getSearchText<T>(item: T): string {
  return JSON.stringify(item ?? '').toLowerCase();
}

interface UseSearchAndFilterOptions<T> {
  list: T[];
  needsEdit?: (item: T) => boolean;
  onCriteriaChange?: () => void;
}

function useSearchAndFilter<T>({
  list,
  needsEdit,
  onCriteriaChange,
}: UseSearchAndFilterOptions<T>) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilterState] = useState<ListFilter>('all');
  const [refreshKey, setRefreshKey] = useState(0);

  const toEditCount = useMemo(
    () => (needsEdit ? list.filter(needsEdit).length : 0),
    [list, needsEdit]
  );

  const visibleIndexes = useMemo(() => {
    const query = search.trim().toLowerCase();
    return list
      .map((_, index) => index)
      .filter(
        (index) =>
          (filter === 'all' || !needsEdit || needsEdit(list[index])) &&
          (!query || getSearchText(list[index]).includes(query))
      );
    // `list` and `needsEdit` are deliberately left out: re-matching on every
    // edit would make an item vanish while it is being edited. `refreshKey`
    // forces a re-match when the same criteria are re-submitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, filter, list.length, refreshKey]);

  const onSearchInputChange = (value: string) => {
    setSearchInput(value);
    if (!value) {
      setSearch('');
      onCriteriaChange?.();
    }
  };

  const onSearch = (value: string) => {
    setSearch(value);
    setRefreshKey((key) => key + 1);
    onCriteriaChange?.();
  };

  const setFilter = (value: ListFilter) => {
    setFilterState(value);
    setRefreshKey((key) => key + 1);
    onCriteriaChange?.();
  };

  const refresh = () => {
    setRefreshKey((key) => key + 1);
  };

  const resetCriteria = () => {
    setSearchInput('');
    setSearch('');
    setFilterState('all');
    setRefreshKey((key) => key + 1);
    onCriteriaChange?.();
  };

  const isFiltering = search.trim() !== '' || (!!needsEdit && filter !== 'all');

  return {
    isFiltering,
    resetCriteria,
    refresh,
    searchInput,
    onSearchInputChange,
    onSearch,
    filter,
    setFilter,
    toEditCount,
    visibleIndexes,
  };
}

export default useSearchAndFilter;
