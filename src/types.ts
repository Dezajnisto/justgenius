export type Provider = {
  id: string;
  label: string;
  kind: 'plusvibe' | 'bratuha' | 'openai';
  baseUrl: string;
  hasKey: boolean;
  enabled: boolean;
  meta: Record<string, unknown>;
  updatedAt: string;
};

export type Asset = { id: string; file: string; mime: string; name: string };

export type JobKind = 'image' | 'video' | 'music' | 'audio';

export type Job = {
  id: string;
  kind: JobKind;
  provider: 'plusvibe' | 'bratuha';
  model: string;
  title: string;
  prompt: string;
  params: Record<string, unknown>;
  status: 'queued' | 'running' | 'success' | 'fail';
  error: string;
  priceRub: number;
  providerJobId: string;
  createdAt: string;
  startedAt: string;
  finishedAt: string;
  assets: Asset[];
};

export type PlusVibeParam = {
  key: string;
  label: string;
  type: string;
  default: string;
  required: boolean;
  options: string[] | null;
  optionLabels: string[] | null;
};

export type PlusVibeVariant = { addressAs: string; label: string; priceRub: number; priceStatus: string };

export type PlusVibeModel = {
  model: string;
  kind: string;
  label: string;
  note: string;
  unit: string;
  fromRub: number;
  variants: PlusVibeVariant[];
  params: PlusVibeParam[];
};

export type BratuhaTool = {
  slug: string;
  name: string;
  description: string;
  kind: JobKind;
  provider: string;
  priceType: string;
  fromRub: number | null;
  currency: string;
};

export type ChatProvider = { id: string; label: string; kind: string; hasKey: boolean; models: string[]; error: string };

export type ChatSummary = {
  id: string;
  title: string;
  provider: string;
  model: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
};

export type Message = {
  id: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string;
  model: string;
  error: string;
  meta: { reasoning?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } | null };
  createdAt: string;
};

export type SchemaField = {
  key: string;
  title: string;
  description: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'enum';
  options?: string[];
  optionLabels?: Record<string, string>;
  required: boolean;
  default?: unknown;
  maxLength?: number;
  showIf?: unknown;
  fileKind?: string;
};

export type BrSchema = {
  slug: string;
  name: string;
  schema: {
    type?: string;
    properties?: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  example: Record<string, unknown> | null;
  pricing: Record<string, unknown> | null;
};
