import type { WidgetId, WidgetSize } from '@/types/widget';

export interface HomeWidgetSlot {
  id: WidgetId;
  enabled: boolean;
  size: WidgetSize;
}

export interface HomeStoreData {
  version: 1;
  slots: HomeWidgetSlot[];
}
