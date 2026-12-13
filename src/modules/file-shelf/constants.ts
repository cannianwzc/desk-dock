import type { ShelfGroup, ShelfStoreData } from './types';

export const FILE_SHELF_MODULE_ID = 'file-shelf';

export const DEFAULT_GROUPS: readonly ShelfGroup[] = [
  { id: 'inbox', name: '临时中转', createdAt: 0 },
  { id: 'frequent', name: '常用文件', createdAt: 0 },
];

export const DEFAULT_GROUP_IDS: ReadonlySet<string> = new Set(DEFAULT_GROUPS.map((g) => g.id));

export const DEFAULT_SHELF_DATA: ShelfStoreData = {
  version: 1,
  activeGroupId: 'inbox',
  groups: [...DEFAULT_GROUPS],
  items: [],
};
