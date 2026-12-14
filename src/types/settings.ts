export type SettingPrimitiveValue = boolean | number | string;

export type SettingValuesMap = Record<string, SettingPrimitiveValue>;

interface BaseSettingField {
  key: string;
  label: string;
  description?: string;
}

export interface ToggleSettingField extends BaseSettingField {
  type: 'toggle';
  defaultValue: boolean;
}

export interface SegmentedOption {
  value: string;
  label: string;
}

export interface SegmentedSettingField extends BaseSettingField {
  type: 'segmented';
  options: readonly SegmentedOption[];
  defaultValue: string;
}

export interface SelectSettingField extends BaseSettingField {
  type: 'select';
  options: readonly SegmentedOption[];
  defaultValue: string;
}

export interface SliderSettingField extends BaseSettingField {
  type: 'slider';
  min: number;
  max: number;
  step: number;
  unit?: string;
  defaultValue: number;
}

export interface TextSettingField extends BaseSettingField {
  type: 'text';
  placeholder?: string;
  multiline?: boolean;
  maxLength?: number;
  defaultValue: string;
}

/** 面向未来 AI 积木等需要密钥/Token 配置的通用掩码输入字段。 */
export interface SecretSettingField extends BaseSettingField {
  type: 'secret';
  placeholder?: string;
  maxLength?: number;
  defaultValue: string;
}

export type SettingFieldSchema =
  | ToggleSettingField
  | SegmentedSettingField
  | SelectSettingField
  | SliderSettingField
  | TextSettingField
  | SecretSettingField;

export interface SettingSectionSchema {
  id: string;
  title: string;
  description?: string;
  fields: readonly SettingFieldSchema[];
}

export function resolveDefaultSettings(
  sections: readonly SettingSectionSchema[] | undefined,
): SettingValuesMap {
  const result: SettingValuesMap = {};
  if (!sections) return result;
  for (const section of sections) {
    for (const field of section.fields) {
      result[field.key] = field.defaultValue;
    }
  }
  return result;
}
