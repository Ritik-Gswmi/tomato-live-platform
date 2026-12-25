import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ToolDefinition { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> }; }
export interface ToolCall { id: string; function: { name: string; arguments: string }; }
export interface LlmTurn { content?: string | null; tool_calls?: ToolCall[]; }

export abstract class LlmProvider {
  abstract complete(messages: unknown[], tools: ToolDefinition[], requireTool?: boolean): Promise<LlmTurn>;
}

@Injectable()
export class OpenAiCompatibleProvider extends LlmProvider {
  constructor(private readonly config: ConfigService) { super(); }
  async complete(messages: unknown[], tools: ToolDefinition[], requireTool = false): Promise<LlmTurn> {
    const key = this.config.get<string>('SUPPORT_LLM_API_KEY');
    const base = this.config.get<string>('SUPPORT_LLM_BASE_URL') ?? 'https://api.openai.com/v1';
    const model = this.config.get<string>('SUPPORT_LLM_MODEL');
    if (!key || !model) throw new Error('Support LLM is not configured');
    const response = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, tools, tool_choice: requireTool ? 'required' : 'auto', temperature: 0 }),
      signal: AbortSignal.timeout(Number(this.config.get('SUPPORT_LLM_TIMEOUT_MS') ?? 8000)),
    });
    if (!response.ok) throw new Error(`Support LLM returned HTTP ${response.status}`);
    const payload = await response.json() as { choices?: Array<{ message?: LlmTurn }> };
    const turn = payload.choices?.[0]?.message;
    if (!turn) throw new Error('Support LLM returned an empty response');
    return turn;
  }
}
