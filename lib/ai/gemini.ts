import { ApiError, GoogleGenAI } from "@google/genai";
import { GEMINI_MODELS } from "../ai-config";
import type { AiChatMessage, AiChatRequest, AiChatResponse, AiImageGenerationRequest, AiImageGenerationResponse, AiImageProvider, AiMediaAnalysisRequest, AiMediaProvider, AiTokenUsage } from "./types";
import { AiProviderError } from "./types";

function messageText(content: string | { type: string; text?: string }[]): string {
  if (typeof content === "string") return content;
  return content.map((p) => (p.type === "text" ? p.text ?? "" : "")).join(" ");
}

function toGeminiContents(messages: AiChatMessage[]) {
  return messages
    .filter((message) => message.role !== "system")
    .map((message) => {
      const parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }> = [];
      if (typeof message.content === "string") {
        parts.push({ text: message.content });
      } else {
        for (const p of message.content) {
          if (p.type === "text") parts.push({ text: p.text });
          else if (p.type === "image_url") {
            const url = p.image_url.url;
            const m = /^data:([^;]+);base64,(.*)$/.exec(url);
            if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
          }
        }
      }
      return { role: message.role === "assistant" ? "model" : "user", parts };
    });
}

function toUsage(response: { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }): AiTokenUsage | undefined {
  const meta = response.usageMetadata;
  if (!meta?.promptTokenCount && !meta?.candidatesTokenCount) return undefined;
  return {
    promptTokens: meta.promptTokenCount,
    completionTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0) || undefined,
  };
}

/**
 * ⚠️ تحديث 2026-12: المالك أضاف مفتاح Google صالح بصيغة `AQ.…` (تقرير
 * إعادة التفعيل) — المتحقق منه حيًا: قائمة الموديلات + `gemini-3.6-flash`
 * متاحين. مهام النصوص لسه على Groq/NVIDIA عبر راوتر المهام
 * (`AI_PROVIDER_BY_TASK` في `lib/ai/routing.ts`) — Gemini بيتفعل تلقائيًا
 * في المسارات اللي بتقبل مفتاحه (file_analysis، مهام الصور، page-vision).
 *
 * Server-side adapter for the current Google Gen AI SDK. It deliberately
 * exposes only the provider-neutral text contract; file/image payloads and
 * image generation are introduced with their dedicated flows in later phases.
 */
/**
 * 🔑 P3: هل المفتاح **صالح الصيغة** كمفتاح Google API؟
 *
 * صيغتا Google API:
 *   • القديمة: `AIza…` (~39 حرفًا).
 *   • الجديدة (2026+): `AQ.` + سلسلة base62 — نفس الصيغة اللي بيصدرها
 *     Google AI Studio حاليًا. المفتاح القديم في البيئة كان NVIDIA بصيغة
 *     `sk-…` ⇒ بيرجع false ⇒ أي مسار بيدّي Gemini كمرشح بيتخطّاه فورًا
 *     بدل نداء 400 مضمون. لما المالك يضيف مفتاح Google حقيقي بأي صيغة،
 *     المسارات بتتفعّل تلقائيًا بلا كود.
 */
export function isPlausibleGeminiKey(key: string | undefined | null): boolean {
  const trimmed = key?.trim();
  if (typeof trimmed !== "string") return false;
  return /^AIza[0-9A-Za-z_-]{30,}$/.test(trimmed) || /^AQ\.[0-9A-Za-z_-]{30,}$/.test(trimmed);
}

export class GeminiProvider implements AiMediaProvider, AiImageProvider {
  readonly name = "gemini" as const;

  async completeChat(input: AiChatRequest): Promise<AiChatResponse> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      console.error("ai/gemini: GEMINI_API_KEY غير معرف");
      throw new AiProviderError("Gemini is not configured", 503, this.name);
    }

    const systemInstruction = input.messages
      .filter((message) => message.role === "system")
      .map((message) => messageText(message.content))
      .join("\n\n")
      .trim();
    const contents = toGeminiContents(input.messages);
    if (contents.length === 0) {
      throw new AiProviderError("Gemini needs a user message", 400, this.name);
    }

    const model = input.model ?? GEMINI_MODELS.analysis;
    try {
      const client = new GoogleGenAI({ apiKey });
      const response = await client.models.generateContent({
        model,
        contents,
        config: {
          ...(systemInstruction ? { systemInstruction } : {}),
          temperature: input.temperature ?? 0.3,
          // ⚠️ السقف اختياري — Gemini بيسمّيها maxOutputTokens.
          ...(input.maxTokens !== undefined
            ? { maxOutputTokens: input.maxTokens }
            : {}),
        },
      });
      const content = response.text?.trim();
      if (!content) {
        console.error("ai/gemini: API response has no text content");
        throw new AiProviderError("Gemini returned an empty response", 502, this.name);
      }

      // The public chat API currently expects OpenAI-compatible `choices`.
      // This compatibility envelope is only returned by routes that opt in.
      return {
        provider: this.name,
        model: response.modelVersion ?? model,
        content,
        payload: { choices: [{ message: { content } }] },
        usage: toUsage(response),
      };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      const status = error instanceof ApiError ? error.status : 502;
      // B4.0.2g-d2: بنرشّ تفاصيل الخطأ الأصلي (زي «API key not valid») جوه
      // الرسالة — الراوتر بيعتمد عليها يفرّق مفتاح باطل عن طلب باطل.
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 200);
      console.error("ai/gemini: API error", status, detail);
      throw new AiProviderError(`Gemini request failed: ${detail}`, status, this.name);
    }
  }

  async analyzeMedia(input: AiMediaAnalysisRequest): Promise<AiChatResponse> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new AiProviderError("Gemini is not configured", 503, this.name);
    try {
      const response = await new GoogleGenAI({ apiKey }).models.generateContent({
        model: GEMINI_MODELS.analysis,
        contents: [{ role: "user", parts: [{ inlineData: { data: input.data, mimeType: input.mimeType } }, { text: input.prompt }] }],
        config: { temperature: 0.2 },
      });
      const content = response.text?.trim();
      if (!content) throw new AiProviderError("Gemini returned an empty response", 502, this.name);
      return { provider: this.name, model: response.modelVersion ?? GEMINI_MODELS.analysis, content, payload: { choices: [{ message: { content } }] }, usage: toUsage(response) };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 200);
      throw new AiProviderError(`Gemini media request failed: ${detail}`, error instanceof ApiError ? error.status : 502, this.name);    }
  }

  /**
   * Task 3B: نفس محرك توليد الصور الحقيقي الحالي تحت العقد الموحّد الجديد —
   * مش مزوّد جديد ولا سلوك جديد، بس غلاف متوافق مع Media Router.
   */
  async generateMedia(input: import("./types").AiMediaGenerationRequest & { model?: string }): Promise<import("./types").AiMediaResult> {
    if (input.imageInput) {
      // تعديل صورة بموديل الصورة الحالي غير مدعوم فعليًا — بنقولها بصراحة.
      throw new AiProviderError("Gemini image model does not support image editing", 400, this.name);
    }
    const generated = await this.generateImage({ prompt: input.prompt });
    return {
      type: "image",
      provider: generated.provider,
      model: generated.model,
      base64: generated.data,
      mimeType: generated.mimeType,
    };
  }

  async generateImage(input: AiImageGenerationRequest): Promise<AiImageGenerationResponse> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new AiProviderError("Gemini is not configured", 503, this.name);
    const prompt = input.prompt.trim();
    if (prompt.length < 3) throw new AiProviderError("Image prompt is too short", 400, this.name);

    try {
      const response = await new GoogleGenAI({ apiKey }).models.generateContent({
        model: GEMINI_MODELS.image,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: { responseModalities: ["IMAGE"] },
      });
      const part = response.candidates?.[0]?.content?.parts?.find((candidate) => candidate.inlineData?.data);
      const inline = part?.inlineData;
      if (!inline?.data) {
        console.error("ai/gemini: image model returned no image part");
        throw new AiProviderError("Gemini did not return an image", 502, this.name);
      }
      return { provider: this.name, model: response.modelVersion ?? GEMINI_MODELS.image, data: inline.data, mimeType: inline.mimeType || "image/png" };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 200);
      throw new AiProviderError(`Gemini image generation failed: ${detail}`, error instanceof ApiError ? error.status : 502, this.name);
    }
  }
}
