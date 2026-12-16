import { createContext, useContext } from 'react';

export interface DisplayAsListItemInfo {
  brief: string;
  href?: string;
  suffix?: string;
  flagged: boolean;
}

export interface DisplayAsListItem {
  getItemInfo: (index: number) => DisplayAsListItemInfo;
  isNewItem: (index: number) => boolean;
  expandAll: boolean;
}

export const DisplayAsListItemContext = createContext<
  DisplayAsListItem | undefined
>(undefined);

export interface DisplayAsListItemState extends DisplayAsListItemInfo {
  isNew: boolean;
  expandAll: boolean;
}

export function useDisplayAsListItem(index: number): DisplayAsListItemState {
  const context = useContext(DisplayAsListItemContext);
  return {
    brief: '',
    flagged: false,
    ...context?.getItemInfo(index),
    isNew: context?.isNewItem(index) ?? false,
    expandAll: context?.expandAll ?? false,
  };
}
