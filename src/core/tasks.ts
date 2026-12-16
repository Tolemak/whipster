import { asArray, asObject, asString } from "./json.ts";
import type { Task, TaskStatus } from "./types.ts";

function statusOf(value: unknown): TaskStatus {
  if (value === "completed" || value === "cancelled" || value === "deleted") {
    return "done";
  }
  return value === "in_progress" ? "active" : "open";
}

function listOf(items: readonly unknown[]): readonly Task[] {
  return items.map((item, index) => {
    const raw = asObject(item);
    return {
      id: String(index + 1),
      text: asString(raw.content) || asString(raw.step),
      status: statusOf(raw.status),
    };
  });
}

function setStatus(tasks: readonly Task[], id: string, status: TaskStatus): readonly Task[] {
  return tasks.map((task) => (task.id === id ? { ...task, status } : task));
}

function advance(tasks: readonly Task[]): readonly Task[] {
  const finished = tasks.map((task) => (task.status === "active" ? { ...task, status: "done" as const } : task));
  const next = finished.find((task) => task.status === "open");
  return next === undefined ? finished : setStatus(finished, next.id, "active");
}

function updatePlan(tasks: readonly Task[], input: Record<string, unknown>): readonly Task[] {
  if (Array.isArray(input.items) || Array.isArray(input.plan)) {
    return listOf(asArray(input.items ?? input.plan));
  }
  if (input.advance === true) {
    return advance(tasks);
  }
  const finished = asArray(input.done).reduce<readonly Task[]>(
    (list, id) => setStatus(list, String(id), "done"),
    tasks,
  );
  return input.start === undefined ? finished : setStatus(finished, String(input.start), "active");
}

export function applyTasks(
  tasks: readonly Task[],
  toolName: string,
  input: Record<string, unknown>,
  response: unknown,
): readonly Task[] {
  if (toolName === "TodoWrite") {
    return listOf(asArray(input.todos));
  }
  if (toolName === "update_plan" || toolName.endsWith("__update_plan")) {
    return updatePlan(tasks, input);
  }
  if (toolName === "TaskCreate") {
    const id = asString(asObject(asObject(response).task).id) || String(tasks.length + 1);
    return [...tasks, { id, text: asString(input.subject), status: "open" }];
  }
  if (toolName === "TaskUpdate" && input.status !== undefined) {
    return setStatus(tasks, asString(input.taskId), statusOf(input.status));
  }
  return tasks;
}

export function openTasks(tasks: readonly Task[]): readonly Task[] {
  return tasks.filter((task) => task.status === "open");
}
