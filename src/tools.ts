type JsonSchema = Record<string, unknown>;

type Todo = {
  id: number;
  title: string;
  done: boolean;
};

export type OmniTool = {
  name: string;
  description: string;
  parameters: JsonSchema;
  execute: (args: Record<string, unknown>) => Promise<string> | string;
};

const notes: string[] = [];
const todos: Todo[] = [];
let todoId = 1;

export const omniTools: OmniTool[] = [
  {
    name: "get_current_time",
    description: "获取当前日期和时间。用户问现在几点、今天日期、星期几时调用。",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return JSON.stringify({
        timezone: "Asia/Shanghai",
        current_time: new Date().toLocaleString("zh-CN", {
          timeZone: "Asia/Shanghai",
          hour12: false,
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      });
    },
  },
  {
    name: "echo",
    description: "把用户提供的文本原样返回。用于验证模型是否能正确传入字符串参数。",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "要回显的文本。",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
    execute(args) {
      return JSON.stringify({ echo: asString(args.text) });
    },
  },
  {
    name: "calculate",
    description: "执行简单四则运算。用于验证模型是否能传入数字和枚举参数。",
    parameters: {
      type: "object",
      properties: {
        a: {
          type: "number",
          description: "第一个数字。",
        },
        b: {
          type: "number",
          description: "第二个数字。",
        },
        operator: {
          type: "string",
          enum: ["add", "subtract", "multiply", "divide"],
          description: "运算类型：add 加、subtract 减、multiply 乘、divide 除。",
        },
      },
      required: ["a", "b", "operator"],
      additionalProperties: false,
    },
    execute(args) {
      const a = asNumber(args.a);
      const b = asNumber(args.b);
      const operator = asString(args.operator);

      if (a === null || b === null) {
        return JSON.stringify({ error: "a 和 b 必须是数字。" });
      }

      if (operator === "divide" && b === 0) {
        return JSON.stringify({ error: "除数不能为 0。" });
      }

      const result =
        operator === "add"
          ? a + b
          : operator === "subtract"
            ? a - b
            : operator === "multiply"
              ? a * b
              : operator === "divide"
                ? a / b
                : null;

      if (result === null) {
        return JSON.stringify({ error: `未知运算类型：${operator}` });
      }

      return JSON.stringify({ a, b, operator, result });
    },
  },
  {
    name: "save_note",
    description: "保存一条短笔记。用于验证模型是否能把用户输入写入工具状态。",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "要保存的笔记内容。",
        },
      },
      required: ["content"],
      additionalProperties: false,
    },
    execute(args) {
      const content = asString(args.content).trim();
      if (!content) {
        return JSON.stringify({ error: "笔记内容不能为空。" });
      }

      notes.push(content.slice(0, 500));
      return JSON.stringify({ saved: true, count: notes.length, latest: notes.at(-1) });
    },
  },
  {
    name: "list_notes",
    description: "列出当前会话中保存过的短笔记。用于验证工具状态能否被再次读取。",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return JSON.stringify({ count: notes.length, notes });
    },
  },
  {
    name: "create_todo",
    description: "创建一个待办事项。用于验证模型能否写入结构化状态。",
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "待办事项标题。",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
    execute(args) {
      const title = asString(args.title).trim();
      if (!title) {
        return JSON.stringify({ error: "待办标题不能为空。" });
      }

      const todo: Todo = { id: todoId, title: title.slice(0, 120), done: false };
      todoId += 1;
      todos.push(todo);
      return JSON.stringify({ created: todo });
    },
  },
  {
    name: "list_todos",
    description: "列出当前会话里的待办事项。用于验证工具是否能读取结构化状态。",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return JSON.stringify({ count: todos.length, todos });
    },
  },
  {
    name: "complete_todo",
    description: "按 ID 完成一个待办事项。用于验证模型是否能基于已有工具结果继续写入状态。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description: "待办事项 ID。",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    execute(args) {
      const id = asNumber(args.id);
      if (id === null) {
        return JSON.stringify({ error: "id 必须是数字。" });
      }

      const todo = todos.find((item) => item.id === id);
      if (!todo) {
        return JSON.stringify({ error: `没有找到 ID 为 ${id} 的待办事项。` });
      }

      todo.done = true;
      return JSON.stringify({ completed: todo });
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

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
