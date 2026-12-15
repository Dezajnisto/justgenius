import type { BrSchema } from '../types';

type JsonSchema = NonNullable<BrSchema['schema']>;

function evalCond(cond: unknown, values: Record<string, unknown>): boolean {
  if (!cond) return true;
  const c = cond as Record<string, unknown>;
  if (c.op === 'and') return ((c.conditions as unknown[]) || []).every((x) => evalCond(x, values));
  if (c.op === 'or') return ((c.conditions as unknown[]) || []).some((x) => evalCond(x, values));
  const raw = values[String(c.field)];
  const actual = raw === undefined || raw === null ? '' : String(raw);
  const expected = c.value;
  const op = String(c.operator || '==');
  if (op === '!=') return actual !== String(expected ?? '');
  if (op === 'in') return Array.isArray(expected) && expected.map(String).includes(actual);
  if (op === 'not_in') return Array.isArray(expected) && !expected.map(String).includes(actual);
  return actual === String(expected ?? '');
}

export type FieldInfo = {
  key: string;
  title: string;
  description: string;
  required: boolean;
  enumValues: string[] | null;
  optionLabels: Record<string, string> | null;
  fieldType: 'enum' | 'number' | 'boolean' | 'array' | 'object' | 'string';
  multiline: boolean;
  maxLength?: number;
  isFile: boolean;
  default?: unknown;
};

export function visibleFields(schema: JsonSchema, values: Record<string, unknown>): FieldInfo[] {
  const props = schema.properties || {};
  const topRequired = new Set(schema.required || []);
  const out: FieldInfo[] = [];
  for (const [key, rawProp] of Object.entries(props)) {
    const p = rawProp as Record<string, unknown>;
    if (p['x-bratuha-show-if'] && !evalCond(p['x-bratuha-show-if'], values)) continue;

    const enumValues = Array.isArray(p.enum) ? (p.enum as unknown[]).map(String) : null;
    const type = String(p.type || 'string');
    let fieldType: FieldInfo['fieldType'] = 'string';
    if (enumValues) fieldType = 'enum';
    else if (type === 'number' || type === 'integer') fieldType = 'number';
    else if (type === 'boolean') fieldType = 'boolean';
    else if (type === 'array') fieldType = 'array';
    else if (type === 'object') fieldType = 'object';

    const label = String(p.title || key);
    const maxLen = typeof p.maxLength === 'number' ? p.maxLength : undefined;
    const multiline =
      fieldType === 'string' &&
      ((maxLen !== undefined && maxLen > 200) ||
        /prompt|lyrics|text|description|style|tags|negative|instruction/i.test(key));

    out.push({
      key,
      title: label,
      description: String(p.description || ''),
      required: topRequired.has(key) || Boolean(p['x-bratuha-required-when-visible']),
      enumValues,
      optionLabels: (p['x-bratuha-option-labels'] as Record<string, string>) || null,
      fieldType,
      multiline,
      maxLength: maxLen,
      isFile: Boolean(p['x-bratuha-file-kind']),
      default: p.default,
    });
  }
  return out;
}

export function initSchemaValues(schema: JsonSchema): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [key, rawProp] of Object.entries(schema.properties || {})) {
    const p = rawProp as Record<string, unknown>;
    if (p.default !== undefined) values[key] = p.default;
    else if (Array.isArray(p.enum) && p.enum.length && (p.type === 'string' || !p.type)) values[key] = p.enum[0];
  }
  return values;
}

/** Собираем input для Bratuha из значений формы: пустые поля выкидываем, массивы - из строк. */
export function buildSchemaInput(schema: JsonSchema, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fields = visibleFields(schema, values);
  const props = schema.properties || {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    const p = props[f.key] as Record<string, unknown>;
    if (f.fieldType === 'array') {
      if (!Array.isArray(v) && String(v).trim() === '') continue;
      if (Array.isArray(v)) out[f.key] = v;
      else out[f.key] = String(v)
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (f.fieldType === 'object') {
      if (typeof v === 'string') {
        try {
          out[f.key] = JSON.parse(v);
        } catch {
          throw new Error(`Поле «${f.title}»: невалидный JSON`);
        }
      } else out[f.key] = v;
    } else if (f.fieldType === 'number') {
      const n = Number(v);
      if (Number.isNaN(n)) throw new Error(`Поле «${f.title}»: нужно число`);
      out[f.key] = n;
    } else if (f.fieldType === 'boolean') {
      out[f.key] = v === true || v === 'true';
    } else {
      out[f.key] = String(v);
    }
    void p;
  }
  return out;
}

export function SchemaForm({
  schema,
  values,
  onChange,
}: {
  schema: JsonSchema;
  values: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const fields = visibleFields(schema, values);
  if (!fields.length) return <div className="hint">У инструмента нет параметров.</div>;

  const set = (key: string, value: unknown) => onChange({ ...values, [key]: value });

  return (
    <div className="form-grid">
      {fields.map((f) => {
        const v = values[f.key];
        const id = `f-${f.key}`;
        return (
          <div key={f.key} className={f.multiline || f.fieldType === 'array' || f.fieldType === 'object' ? 'field wide' : 'field'}>
            <label className="caption" htmlFor={id}>
              {f.title}
              {f.required ? <span className="req"> *</span> : null}
            </label>

            {f.fieldType === 'enum' && f.enumValues ? (
              <select
                id={id}
                className="select"
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value)}
              >
                {f.enumValues.map((opt) => (
                  <option key={opt} value={opt}>
                    {f.optionLabels?.[opt] || opt}
                  </option>
                ))}
              </select>
            ) : f.fieldType === 'boolean' ? (
              <label className="check-row">
                <input id={id} type="checkbox" checked={v === true || v === 'true'} onChange={(e) => set(f.key, e.target.checked)} />
                <span>Да</span>
              </label>
            ) : f.fieldType === 'number' ? (
              <input
                id={id}
                className="input"
                type="number"
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value)}
              />
            ) : f.fieldType === 'array' || f.fieldType === 'object' ? (
              <textarea
                id={id}
                className="textarea mono"
                rows={f.fieldType === 'array' ? 2 : 3}
                placeholder={f.fieldType === 'array' ? 'По одному значению на строку (например, ссылки на изображения)' : 'JSON'}
                value={Array.isArray(v) ? v.join('\n') : v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value)}
              />
            ) : f.multiline ? (
              <textarea
                id={id}
                className="textarea"
                rows={4}
                placeholder={f.isFile ? 'https://… публичная ссылка на файл' : ''}
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value)}
              />
            ) : (
              <input
                id={id}
                className="input"
                type="text"
                placeholder={f.isFile ? 'https://… публичная ссылка на файл' : ''}
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}

            {f.description ? (
              <div className="field-desc" title={f.description}>
                {f.description.length > 220 ? f.description.slice(0, 220) + '…' : f.description}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
