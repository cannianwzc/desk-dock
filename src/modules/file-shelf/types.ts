export type ShelfViewMode = 'grid' | 'list';

export interface ShelfGroup {
  id: string;
  name: string;
  createdAt: number;
}

export interface ShelfItem {
  id: string;
  groupId: string;
  name: string;
  path: string;
  isDir: boolean;
  extension: string;
  sizeBytes: number;
  addedAt: number;
}

export interface ShelfStoreData {
  version: number;
  activeGroupId: string;
  viewMode?: ShelfViewMode;
  groups: ShelfGroup[];
  items: ShelfItem[];
}
