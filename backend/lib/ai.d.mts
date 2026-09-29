export interface AIUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export function embed(
  text: string,
  apiKey?: string | null,
  onUsage?: (usage: AIUsage) => Promise<unknown> | unknown,
): Promise<number[] | null>;
