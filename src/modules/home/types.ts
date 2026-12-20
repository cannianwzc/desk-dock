import type { SettingValuesMap } from '@/types/settings';
import type { WidgetId, WidgetSize } from '@/types/widget';

export interface HomeWidgetSlot {
  id: WidgetId;
  enabled: boolean;
  size: WidgetSize;
}

export interface HomeWidgetPlacement {
  /** 首页卡片实例唯一 ID，支持同一组件拖出多个独立配置的副本 */
  instanceId: string;
  widgetId: WidgetId;
  /** 可选实例自定义名称（如「工作文件」「紧急待办」） */
  customTitle?: string;
  /** 该实例专属配置覆盖（如绑定指定文件分组、优先级筛选等） */
  config?: SettingValuesMap;
  /** 容器内 12 栅格占宽（3 ~ 12） */
  colSpan: number;
  /** 容器内占高行数（2 ~ 8，每行 64px） */
  rowSpan: number;
  /** 是否在非布局模式下显示组件标题栏（默认 true） */
  showHeader?: boolean;
}

export interface HomeContainer {
  id: string;
  title: string;
  /** 首页 12 栅格画布上的占宽（4 ~ 12） */
  colSpan: number;
  /** 容器内部组件是否紧密贴合 */
  compact: boolean;
  /** 是否在非布局模式下显示容器标题栏与外框（默认 true） */
  showHeader?: boolean;
  items: HomeWidgetPlacement[];
}

export interface HomeStoreData {
  version: 2;
  containers: HomeContainer[];
  slots: HomeWidgetSlot[];
}
