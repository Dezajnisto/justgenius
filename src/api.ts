import type {
  Asset,
  BrSchema,
  BratuhaTool,
  ChatProvider,
  ChatSummary,
  Job,
  Message,
  PlusVibeModel,
  Provider,
} from './types';

export type JgApi = {
  info(): Promise<{ version: string; dataDir: string }>;
  providers(): Promise<Provider[]>;
  saveProvider(id: string, patch: { label?: string; baseUrl?: string; apiKey?: string; removeKey?: boolean }): Promise<Provider>;
  testProvider(id: string): Promise<{ ok: boolean; message: string; meta?: Record<string, unknown> }>;

  plusvibeCatalog(force?: boolean): Promise<{ models: PlusVibeModel[] }>;
  bratuhaTools(force?: boolean): Promise<{ tools: BratuhaTool[] }>;
  bratuhaSchema(slug: string, force?: boolean): Promise<BrSchema>;

  chatProviders(force?: boolean): Promise<ChatProvider[]>;
  chats(): Promise<ChatSummary[]>;
  chatGet(id: string): Promise<{ chat: ChatSummary; messages: Message[] }>;
  chatCreate(): Promise<ChatSummary>;
  chatDelete(id: string): Promise<boolean>;
  chatRename(id: string, title: string): Promise<ChatSummary>;
  chatSend(payload: { chatId: string | null; providerId: string; model: string; content: string }): Promise<{
    chat: ChatSummary;
    userMessage: Message;
    assistantMessage: Message;
  }>;
  chatAbort(messageId: string): Promise<boolean>;

  generatePlusvibe(payload: {
    kind: string;
    model: string;
    prompt: string;
    opts: Record<string, unknown>;
    maxPrice?: number;
  }): Promise<Job>;
  generateBratuha(payload: {
    kind: string;
    tool: string;
    toolName?: string;
    input: Record<string, unknown>;
    maxPrice?: number;
  }): Promise<Job>;

  jobs(opts?: { kind?: string }): Promise<Job[]>;
  job(id: string): Promise<Job>;
  jobDelete(id: string): Promise<boolean>;
  jobRetry(id: string): Promise<Job>;

  assetReveal(id: string): Promise<boolean>;
  assetSave(id: string): Promise<{ saved: boolean; filePath?: string }>;

  onJobUpdate(cb: (job: Job) => void): () => void;
  onChatDelta(cb: (e: { chatId: string; messageId: string; delta?: string; reasoning?: string }) => void): () => void;
  onChatDone(cb: (e: { chatId: string; messageId: string; message: Message; chat: ChatSummary }) => void): () => void;
};

declare global {
  interface Window {
    jg: JgApi;
  }
}

export const jg: JgApi = window.jg;

export function assetUrl(file: string): string {
  return 'jg://asset/' + file.split('/').map(encodeURIComponent).join('/');
}

export type { Asset, BrSchema, BratuhaTool, ChatProvider, ChatSummary, Job, Message, PlusVibeModel, Provider };
