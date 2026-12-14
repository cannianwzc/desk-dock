import { Eye, EyeOff } from 'lucide-react';
import { memo, useState } from 'react';

import type {
  SecretSettingField,
  SegmentedSettingField,
  SelectSettingField,
  SettingFieldSchema,
  SettingPrimitiveValue,
  SettingSectionSchema,
  SettingValuesMap,
  SliderSettingField,
  TextSettingField,
  ToggleSettingField,
} from '@/types/settings';

interface SettingsFormProps {
  sections: readonly SettingSectionSchema[];
  values: SettingValuesMap;
  onChange: (key: string, value: SettingPrimitiveValue) => void;
}

function ToggleFieldControl({
  field,
  value,
  onChange,
}: {
  field: ToggleSettingField;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2.5">
      <div className="min-w-0">
        <p className="text-[11.5px] font-medium">{field.label}</p>
        {field.description ? (
          <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {field.description}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={field.label}
        onClick={() => onChange(!value)}
        className="fluent-switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5"
        style={{ background: value ? 'var(--accent)' : 'var(--surface-subtle-hover)' }}
      >
        <span className="fluent-switch-thumb" />
      </button>
    </div>
  );
}

function SegmentedFieldControl({
  field,
  value,
  onChange,
}: {
  field: SegmentedSettingField;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="min-w-0">
        <p className="text-[11.5px] font-medium">{field.label}</p>
        {field.description ? (
          <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {field.description}
          </p>
        ) : null}
      </div>
      <div
        className="grid gap-1 rounded-xl p-0.5"
        style={{
          background: 'var(--surface-subtle)',
          gridTemplateColumns: `repeat(${Math.max(1, field.options.length)}, minmax(0, 1fr))`,
        }}
      >
        {field.options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className="fluent-pill cursor-pointer truncate rounded-lg px-2 py-1 text-[11px] font-medium"
              style={
                active
                  ? {
                      background: 'var(--surface-card-hover)',
                      color: 'var(--text-primary)',
                      boxShadow: 'var(--shadow-card)',
                    }
                  : { color: 'var(--text-secondary)' }
              }
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SelectFieldControl({
  field,
  value,
  onChange,
}: {
  field: SelectSettingField;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-[11.5px] font-medium">{field.label}</label>
      {field.description ? (
        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {field.description}
        </p>
      ) : null}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-[11.5px] focus:outline-none"
        style={{
          background: 'var(--surface-input)',
          border: '1px solid var(--border-card)',
          color: 'var(--text-primary)',
        }}
      >
        {field.options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function SliderFieldControl({
  field,
  value,
  onChange,
}: {
  field: SliderSettingField;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium">{field.label}</span>
        <span
          className="rounded-md px-1.5 py-px text-[10.5px] font-semibold tabular-nums"
          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          {value}
          {field.unit ?? ''}
        </span>
      </div>
      {field.description ? (
        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {field.description}
        </p>
      ) : null}
      <input
        type="range"
        min={field.min}
        max={field.max}
        step={field.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full"
        style={{ background: 'var(--surface-subtle-hover)', accentColor: 'var(--accent)' }}
      />
    </div>
  );
}

function TextFieldControl({
  field,
  value,
  onChange,
}: {
  field: TextSettingField;
  value: string;
  onChange: (v: string) => void;
}) {
  const commonStyle = {
    background: 'var(--surface-input)',
    border: '1px solid var(--border-card)',
    color: 'var(--text-primary)',
  };
  return (
    <div className="space-y-1">
      <label className="block text-[11.5px] font-medium">{field.label}</label>
      {field.description ? (
        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {field.description}
        </p>
      ) : null}
      {field.multiline ? (
        <textarea
          rows={3}
          value={value}
          maxLength={field.maxLength ?? 500}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full resize-none rounded-lg px-2.5 py-1.5 text-[11.5px] focus:outline-none"
          style={commonStyle}
        />
      ) : (
        <input
          type="text"
          value={value}
          maxLength={field.maxLength ?? 120}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-lg px-2.5 py-1.5 text-[11.5px] focus:outline-none"
          style={commonStyle}
        />
      )}
    </div>
  );
}

function SecretFieldControl({
  field,
  value,
  onChange,
}: {
  field: SecretSettingField;
  value: string;
  onChange: (v: string) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div className="space-y-1">
      <label className="block text-[11.5px] font-medium">{field.label}</label>
      {field.description ? (
        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {field.description}
        </p>
      ) : null}
      <div className="relative flex items-center">
        <input
          type={revealed ? 'text' : 'password'}
          value={value}
          maxLength={field.maxLength ?? 256}
          placeholder={field.placeholder ?? '输入密钥或 API Key…'}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-lg py-1.5 pr-8 pl-2.5 font-mono text-[11.5px] focus:outline-none"
          style={{
            background: 'var(--surface-input)',
            border: '1px solid var(--border-card)',
            color: 'var(--text-primary)',
          }}
        />
        <button
          type="button"
          aria-label={revealed ? '隐藏内容' : '显示内容'}
          onClick={() => setRevealed((prev) => !prev)}
          className="fluent-icon-btn absolute right-1 cursor-pointer rounded-md p-1"
        >
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}

function renderField(
  field: SettingFieldSchema,
  rawValue: SettingPrimitiveValue | undefined,
  onChange: (key: string, value: SettingPrimitiveValue) => void,
) {
  switch (field.type) {
    case 'toggle':
      return (
        <ToggleFieldControl
          field={field}
          value={typeof rawValue === 'boolean' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
    case 'segmented':
      return (
        <SegmentedFieldControl
          field={field}
          value={typeof rawValue === 'string' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
    case 'select':
      return (
        <SelectFieldControl
          field={field}
          value={typeof rawValue === 'string' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
    case 'slider':
      return (
        <SliderFieldControl
          field={field}
          value={typeof rawValue === 'number' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
    case 'text':
      return (
        <TextFieldControl
          field={field}
          value={typeof rawValue === 'string' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
    case 'secret':
      return (
        <SecretFieldControl
          field={field}
          value={typeof rawValue === 'string' ? rawValue : field.defaultValue}
          onChange={(v) => onChange(field.key, v)}
        />
      );
  }
}

export const SettingsForm = memo(function SettingsForm({
  sections,
  values,
  onChange,
}: SettingsFormProps) {
  return (
    <div className="space-y-2.5">
      {sections.map((section) => (
        <div key={section.id} className="fluent-card space-y-2.5 rounded-2xl p-3">
          <div>
            <p className="text-[12px] font-semibold">{section.title}</p>
            {section.description ? (
              <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {section.description}
              </p>
            ) : null}
          </div>
          <div className="space-y-2.5">
            {section.fields.map((field) => (
              <div key={field.key}>{renderField(field, values[field.key], onChange)}</div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});
