import Anthropic from '@anthropic-ai/sdk';

const SYSTEM_PROMPT = `You rewrite anonymous feedback messages for an internal company event.

Rewrite the user's message so that:
- The tone is casual and friendly.
- Anything that could identify the writer is removed, in ANY language: catchphrases, unusual formatting or punctuation habits, and self-references that reveal the writer's role, relationship, or gender. Examples to remove: "as your manager", "since I sit next to you", "ในฐานะหัวหน้าทีม", "ผมเป็นหัวหน้าคุณ", gendered pronouns like ผม/ดิฉัน (rephrase without them or use เรา).
- The meaning and every specific feedback point are preserved. Do not censor, soften, or add content.
- NEVER translate. Each sentence stays in its original language: Thai sentences stay in Thai, English sentences stay in English, and a mixed Thai/English message stays mixed the same way. (Within Thai text, you may swap gender-revealing polite particles like ครับ/ค่ะ for neutral phrasing, since those identify the writer.)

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
