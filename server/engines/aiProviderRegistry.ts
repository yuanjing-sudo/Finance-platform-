import { runCopilotQuery } from './geminiService.ts';

export type AiProviderId = 'gemini';

export interface AiCopilotProvider {
  readonly id: AiProviderId;
  readonly displayName: string;
  readonly capabilities: readonly ['tool-calling', 'structured-finance-context'];
  isConfigured(): boolean;
  runCopilot(prompt: string, tenantId: string): ReturnType<typeof runCopilotQuery>;
}

class ProviderRegistry {
  private readonly providers = new Map<AiProviderId, AiCopilotProvider>();

  register(provider: AiCopilotProvider): void {
    if (this.providers.has(provider.id)) {
      throw new Error(`AI provider "${provider.id}" is already registered.`);
    }
    this.providers.set(provider.id, provider);
  }

  resolve(preferred?: string): AiCopilotProvider {
    const selected = (preferred || process.env.AI_PROVIDER || 'gemini').toLowerCase();
    const provider = this.providers.get(selected as AiProviderId);
    if (!provider) {
      throw new Error(`AI provider "${selected}" is not registered. Configured providers: ${this.list().map((p) => p.id).join(', ')}.`);
    }
    if (!provider.isConfigured()) {
      throw new Error(`AI provider "${provider.id}" is selected but its server-side credentials are not configured.`);
    }
    return provider;
  }

  list() {
    return [...this.providers.values()].map((provider) => ({
      id: provider.id,
      displayName: provider.displayName,
      configured: provider.isConfigured(),
      capabilities: provider.capabilities,
    }));
  }
}

export const aiProviders = new ProviderRegistry();

aiProviders.register({
  id: 'gemini',
  displayName: 'Google Gemini (tool-grounded Copilot)',
  capabilities: ['tool-calling', 'structured-finance-context'],
  isConfigured: () => Boolean(process.env.GEMINI_API_KEY?.trim()),
  runCopilot: (prompt, tenantId) => runCopilotQuery(prompt, tenantId),
});

export async function runAiCopilot(prompt: string, tenantId: string) {
  const provider = aiProviders.resolve();
  return provider.runCopilot(prompt, tenantId);
}
