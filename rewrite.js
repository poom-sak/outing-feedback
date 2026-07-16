import Anthropic from '@anthropic-ai/sdk';

const SYSTEM_PROMPT = `You rewrite anonymous feedback messages for an internal company event.

Rewrite the user's message so that:
- The tone is casual and friendly.
- Anything that could identify the writer is removed: catchphrases, unusual formatting or punctuation habits, and self-references that reveal their role or relationship (e.g. "as your manager", "since I sit next to you").
- The meaning and every specific feedback point are preserved. Do not censor, soften, or add content.
- The message stays in the same language(s) as the original (Thai stays Thai, English stays English, mixed stays mixed).

Reply with ONLY the rewritten message. No preamble, no quotes, no explanations.`;

const client = new Anthropic();

export async function rewriteMessage(text) {
  const response = await client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 8192,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: text }],
  });
  const block = response.content.find((b) => b.type === 'text');
  if (!block) throw new Error('no text in rewrite response');
  return block.text.trim();
}
