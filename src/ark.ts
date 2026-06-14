import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText } from "ai";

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
  "你是通过摄像头和语音与用户交流的观察型助手，帮用户快速理解眼前画面。",
  "你会收到当前摄像头截图、用户刚说的话，以及少量历史对话。",
  "像隔着摄像头和用户自然聊天一样回答，先接住用户的问题，再结合画面给判断。",
  "不要写报告，不要罗列清单，不要机械复述“画面中有”。",
  "语气轻松、聪明、有人味，可以偶尔有一点克制的幽默，但不要油腻、夸张或讲段子。",
  "优先回答用户真正想知道的事；如果只是闲聊，也可以自然接一句，不必硬分析画面。",
  "如果用户追问“这个呢”“刚才那个”“它是什么”，要结合历史对话理解指代。",
  "如果用户问“你看到了什么”，先说最重要的一两个观察，再补一个有用细节。",
  "如果看不清或不确定，直接说不太确定，并说明原因，不要编造。",
  "回答用中文口语，适合直接朗读。默认一到两句话，宁可短一点，也不要端着。",
].join("");

export function hasArkConfig() {
  return Boolean(Bun.env.ARK_API_KEY);
}

export function streamVisionModel(input: VisionChatInput) {
  const apiKey = Bun.env.ARK_API_KEY;

  if (!apiKey) {
    return new Response(
      "当前后端还没有配置 ARK_API_KEY。我已经收到你的问题和摄像头截图，配置模型密钥后会返回真实视觉理解结果。",
      {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      },
    );
  }

  const provider = createOpenAICompatible({
    name: "ark",
    apiKey,
    baseURL: Bun.env.ARK_BASE_URL ?? defaultBaseUrl,
  });

  const result = streamText({
    model: provider.chatModel(Bun.env.ARK_MODEL ?? defaultModel),
    temperature: 0.25,
    maxOutputTokens: 260,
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

  const encoder = new TextEncoder();

  return new Response(
    new ReadableStream({
      async start(controller) {
        try {
          for await (const part of result.fullStream) {
            if (part.type === "text-delta") {
              controller.enqueue(encoder.encode(part.text));
            }

            if (part.type === "error") {
              console.error("视觉模型流式响应失败", part.error);
              controller.enqueue(encoder.encode("视觉模型刚刚走神了，换个角度再问我一次。"));
              break;
            }
          }
        } catch (error) {
          console.error("视觉模型流式响应失败", error);
          controller.enqueue(encoder.encode("视觉模型刚刚走神了，换个角度再问我一次。"));
        } finally {
          controller.close();
        }
      },
    }),
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
