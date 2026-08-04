import { z } from "zod";
import type { ProviderName } from "@/lib/domain";

export type ModelRunInput<T extends z.ZodTypeAny> = {
  provider: ProviderName;
  model: string;
  system: string;
  prompt: string;
  schema: T;
  stage: string;
  signal?: AbortSignal;
};

export type ModelRunResult<T> = { data: T; inputTokens?: number; outputTokens?: number; raw: string };

export class ProviderConfigurationError extends Error { constructor(message: string) { super(message); this.name = "ProviderConfigurationError"; } }
export class ProviderOutputError extends Error { constructor(message: string) { super(message); this.name = "ProviderOutputError"; } }

export interface ModelProvider {
  readonly name: ProviderName;
  isConfigured(): boolean | Promise<boolean>;
  run<T extends z.ZodTypeAny>(input: ModelRunInput<T>): Promise<ModelRunResult<z.infer<T>>>;
}
