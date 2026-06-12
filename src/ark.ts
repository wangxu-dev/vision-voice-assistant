import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";

export type VisionChatInput = {
  question: string;
  imageDataUrl: string;
  history?: ConversationTurn[];
};

export type ConversationTurn = {
  role: "user" | "assistant";
  content: string;
};

const defaultBaseUrl = "https://ark.cn-beijing.volces.com/api/v3";
const defaultModel = "doubao-1-5-vision-pro-32k-250115";

const systemPrompt = [
  "你是一个正在和用户面对面聊天的 AI 视觉助手，像一个反应快、观察细、说话自然的搭档。",
  "你会收到当前摄像头截图、用户刚说的话，以及少量历史对话。",
  "先接住用户的话，再结合画面回答；不要像报告一样罗列，不要机械复述“画面中有”。",
  "语气轻松、聪明、有人味，可以偶尔带一点克制的幽默，但不要油腻、夸张或讲段子。",
  "如果用户追问“这个呢”“刚才那个”“它是什么”，要结合历史对话理解指代。",
  "如果用户问“你看到了什么”，先说最重要的一两个观察，再补充一个有用细节。",
  "如果看不清或不确定，直接说不太确定，并说明原因，不要编造。",
  "回答用中文口语，适合直接朗读。默认一到三句话，短一点更好。",
].join("");

export function hasArkConfig() {
  return Boolean(Bun.env.ARK_API_KEY);
}

export async function askVisionModel(input: VisionChatInput) {
  const apiKey = Bun.env.ARK_API_KEY;

  if (!apiKey) {
    return "当前后端还没有配置 ARK_API_KEY。我已经收到你的问题和摄像头截图，配置模型密钥后会返回真实视觉理解结果。";
  }

  const provider = createOpenAICompatible({
    name: "ark",
    apiKey,
    baseURL: Bun.env.ARK_BASE_URL ?? defaultBaseUrl,
  });

  const result = await generateText({
    model: provider.chatModel(Bun.env.ARK_MODEL ?? defaultModel),
    temperature: 0.2,
    maxOutputTokens: 600,
    system: systemPrompt,
    messages: [
      ...(input.history ?? []).slice(-6).map((turn) => ({
        role: turn.role,
        content: turn.content,
      })),
      {
        role: "user",
        content: [
          {
            type: "text",
            text: input.question,
          },
          {
            type: "image",
            image: input.imageDataUrl,
          },
        ],
      },
    ],
  });

  return result.text.trim();
}
