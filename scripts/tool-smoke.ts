import { executeOmniTool } from "../src/tools";

type ToolCase = {
  name: string;
  args: Record<string, unknown>;
  assert: (output: unknown) => void;
};

const cases: ToolCase[] = [
  {
    name: "get_current_time",
    args: {},
    assert(output) {
      assertObject(output);
      assert(typeof output.current_time === "string" && output.current_time.length > 0, "current_time should exist");
    },
  },
  {
    name: "echo",
    args: { text: "hello 工具" },
    assert(output) {
      assertObject(output);
      assert(output.echo === "hello 工具", "echo should match input");
    },
  },
  {
    name: "calculate",
    args: { a: 23, b: 19, operator: "multiply" },
    assert(output) {
      assertObject(output);
      assert(output.result === 437, "23 * 19 should be 437");
    },
  },
  {
    name: "save_note",
    args: { content: "我喜欢极简的实时语音界面" },
    assert(output) {
      assertObject(output);
      assert(output.saved === true, "note should be saved");
    },
  },
  {
    name: "list_notes",
    args: {},
    assert(output) {
      assertObject(output);
      assert(Array.isArray(output.notes) && output.notes.includes("我喜欢极简的实时语音界面"), "note should be listed");
    },
  },
  {
    name: "create_todo",
    args: { title: "测试 Omni 工具调用" },
    assert(output) {
      assertObject(output);
      assertObject(output.created);
      assert(output.created.id === 1, "first todo id should be 1");
      assert(output.created.done === false, "new todo should be open");
    },
  },
  {
    name: "list_todos",
    args: {},
    assert(output) {
      assertObject(output);
      assert(Array.isArray(output.todos) && output.todos.length === 1, "todo should be listed");
    },
  },
  {
    name: "complete_todo",
    args: { id: 1 },
    assert(output) {
      assertObject(output);
      assertObject(output.completed);
      assert(output.completed.done === true, "todo should be completed");
    },
  },
];

for (const item of cases) {
  const raw = await executeOmniTool(item.name, JSON.stringify(item.args));
  const output = JSON.parse(raw) as unknown;
  item.assert(output);
  console.log(`✓ ${item.name}`, raw);
}

console.log(`工具测试通过：${cases.length}/${cases.length}`);

function assert(value: boolean, message: string): asserts value {
  if (!value) {
    throw new Error(message);
  }
}

function assertObject(value: unknown): asserts value is Record<string, unknown> {
  assert(Boolean(value) && typeof value === "object" && !Array.isArray(value), "output should be object");
}
