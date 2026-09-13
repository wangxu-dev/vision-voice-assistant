type JsonSchema = Record<string, unknown>;

export type OmniTool = {
  name: string;
  description: string;
  parameters: JsonSchema;
  execute: (args: Record<string, unknown>) => Promise<string> | string;
};

export const omniTools: OmniTool[] = [
  {
    name: "get_current_time",
    description: "获取当前日期和时间。用户问现在几点、今天星期几时调用。",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return new Date().toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    },
  },
  {
    name: "echo",
    description: "把传入文本原样返回，只用于验证工具调用链路。",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "要回显的文本",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
    execute(args) {
      return typeof args.text === "string" ? args.text : "";
    },
  },
];

export function toolSessionDefinitions() {
  return omniTools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export async function executeOmniTool(name: string, rawArguments: string) {
  const tool = omniTools.find((item) => item.name === name);
  if (!tool) {
    return JSON.stringify({ error: `未知工具：${name}` });
  }

  let args: Record<string, unknown> = {};
  if (rawArguments.trim()) {
    try {
      const parsed = JSON.parse(rawArguments) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      return JSON.stringify({ error: "工具参数不是合法 JSON。" });
    }
  }

  try {
    return await tool.execute(args);
  } catch (error) {
    const message = error instanceof Error ? error.message : "工具执行失败。";
    return JSON.stringify({ error: message });
  }
}
