import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";

export type VisionChatInput = {
  question: string;
  imageDataUrl: string;
};

const defaultBaseUrl = "https://ark.cn-beijing.volces.com/api/v3";
const defaultModel = "doubao-1-5-vision-pro-32k-250115";

const systemPrompt = [
  "你是一个 AI 视觉对话助手。",
  "用户正在通过摄像头和语音与你对话，你会收到当前摄像头截图和用户问题。",
  "请优先回答用户真正问的内容，不要机械描述整张图片。",
  "如果用户问“你看到了什么”，请先概括主要物体、人物、场景或动作，再补充明显细节。",
  "如果画面中无法确认某个细节，请明确说明不确定，不要编造。",
  "回答使用中文，语气自然，适合语音播报。",
  "通常控制在一到三句话；只有用户要求详细说明时再展开。",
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
