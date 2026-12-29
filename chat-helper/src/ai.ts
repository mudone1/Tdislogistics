// Text AI, in the same order as the TDIS app: Mistral, Groq, then paid Gemini.

export interface Prompt {
  system: string;
  user: string;
}
export type Ask = (prompt: Prompt) => Promise<string>;

const TIMEOUT_MS = 25_000;
const TEMPERATURE = 0.8;

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Status only: an error body can repeat the private message, and this is logged.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function openAiStyle(url: string, key: string, model: string): Ask {
  return async ({ system, user }) => {
    const data = (await post(url, { authorization: `Bearer ${key}` }, {
      model,
      temperature: TEMPERATURE,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    })) as { choices?: { message?: { content?: string | { text?: string }[] } }[] };
    const content = data.choices?.[0]?.message?.content;
    return Array.isArray(content) ? content.map((c) => c.text ?? "").join("") : content ?? "";
  };
}

function gemini(key: string, model: string): Ask {
  return async ({ system, user }) => {
    const data = (await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { "x-goog-api-key": key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: TEMPERATURE, responseMimeType: "application/json" },
      }
    )) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    return (data.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  };
}

export function providers(env: NodeJS.ProcessEnv = process.env): { name: string; ask: Ask }[] {
  const list: { name: string; ask: Ask }[] = [];
  if (env.MISTRAL_API_KEY) {
    list.push({ name: "Mistral", ask: openAiStyle("https://api.mistral.ai/v1/chat/completions", env.MISTRAL_API_KEY, env.MISTRAL_MODEL || "mistral-small-latest") });
  }
  if (env.GROQ_API_KEY) {
    list.push({ name: "Groq", ask: openAiStyle("https://api.groq.com/openai/v1/chat/completions", env.GROQ_API_KEY, env.GROQ_MODEL || "openai/gpt-oss-120b") });
  }
  if (env.GEMINI_API_KEY) {
    list.push({ name: "Gemini", ask: gemini(env.GEMINI_API_KEY, env.GEMINI_MODEL || "gemini-flash-latest") });
  }
  return list;
}

/** The first provider whose answer `read` accepts. An unusable answer moves on to the next one too. */
export async function firstGoodAnswer<T>(list: { name: string; ask: Ask }[], prompt: Prompt, read: (raw: string) => T): Promise<T> {
  const failures: string[] = [];
  for (const { name, ask } of list) {
    try {
      return read(await ask(prompt));
    } catch (err) {
      failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(failures.join(" | ") || "no AI key is set");
}
