import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

const useSearchStore = create(
  persist(
    (set) => ({
      recentSearches: [],
      searchHistory: true,
      addRecent: (entry) => {
        if (!entry?.personA || !entry?.personB) return;
        set((s) => {
          if (!s.searchHistory) return s;
          const clean = {
            personA: entry.personA,
            personB: entry.personB,
            result: entry.result || null,
            at: new Date().toISOString(),
          };
          const filtered = s.recentSearches.filter(
            (item) => !(item.personA === clean.personA && item.personB === clean.personB)
          );
          return { recentSearches: [clean, ...filtered].slice(0, 12) };
        });
      },
      clearHistory: () => set({ recentSearches: [] }),
      toggleHistory: () => set((s) => ({ searchHistory: !s.searchHistory })),
      setSearchHistory: (searchHistory) => set({ searchHistory: Boolean(searchHistory) }),
    }),
    {
      name: 'kinmap-search',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ recentSearches: s.recentSearches, searchHistory: s.searchHistory }),
    }
  )
);

export default useSearchStore;
