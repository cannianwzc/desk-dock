import type { HomeStoreData, HomeWidgetSlot } from './types';

export const HOME_MODULE_ID = 'home';

export const DEFAULT_HOME_SLOTS: readonly HomeWidgetSlot[] = [
  { id: 'clock', enabled: true, size: 'full' },
  { id: 'todos', enabled: true, size: 'full' },
  { id: 'launcher', enabled: true, size: 'full' },
  { id: 'files', enabled: true, size: 'full' },
  { id: 'clipboard', enabled: true, size: 'full' },
];

export const DEFAULT_HOME_DATA: HomeStoreData = {
  version: 1,
  slots: DEFAULT_HOME_SLOTS.map((slot) => ({ ...slot })),
};
