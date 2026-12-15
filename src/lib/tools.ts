import type OpenAI from "openai";
import { contextRecall, relate, capture } from "./memory";
import type { MemoryEvent } from "./types";

const RECALL_KINDS = new Set([
  "Patient",
  "Symptom",
  "Condition",
  "Medication",
  "MoodEntry",
  "Session",
]);
const REMEMBER_KINDS = new Set([
  "Symptom",
  "Condition",
  "Medication",
  "MoodEntry",
  "Session",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validBoundedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength;
}

export const TOOL_SCHEMAS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "recall_context",
      description:
        "Semantically search the patient's memory graph for relevant facts (medications, symptoms, conditions, mood). Call this first whenever the patient mentions a health topic.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "What to search for, e.g. 'dry cough' or 'blood pressure medications'" },
          kinds: {
            type: "array",
            items: { type: "string", enum: ["Patient", "Symptom", "Condition", "Medication", "MoodEntry", "Session"] },
            description: "Optional: filter to specific node types",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_related",
      description:
        "Traverse the graph from a recalled memory to find relationships (e.g. what conditions a medication may cause). Use the memoryId returned by recall_context.",
      parameters: {
        type: "object",
        properties: {
          memoryId: { type: "string", description: "The memoryId of a node returned by recall_context" },
          rel: { type: "string", description: "Optional relationship filter, e.g. MAY_CAUSE, TREATS, TAKES" },
        },
        required: ["memoryId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remember",
      description:
        "Persist new facts to the patient's memory graph (new symptoms, medications, mood, or other health events mentioned in this conversation).",
      parameters: {
        type: "object",
        properties: {
          events: {
            type: "array",
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["Symptom", "Condition", "Medication", "MoodEntry", "Session"] },
                label: { type: "string", description: "Short label, e.g. 'chest tightness'" },
                text: { type: "string", description: "Full descriptive text to store in memory" },
                relations: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      rel: { type: "string" },
                      toLabel: { type: "string" },
                    },
                    required: ["rel", "toLabel"],
                  },
                },
              },
              required: ["kind", "label", "text"],
            },
          },
        },
        required: ["events"],
      },
    },
  },
];

export async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  patientId: string,
): Promise<string> {
  if (name === "recall_context") {
    if (typeof args.query !== "string" || !args.query.trim() || args.query.length > 500) {
      return "Error: recall_context requires a non-empty query of at most 500 characters.";
    }
    if (
      args.kinds !== undefined &&
      (!Array.isArray(args.kinds) ||
        !args.kinds.every((kind) => typeof kind === "string" && RECALL_KINDS.has(kind)))
    ) {
      return "Error: recall_context kinds were invalid.";
    }
    const chunks = await contextRecall(
      args.query,
      patientId,
      args.kinds as string[] | undefined,
    );
    if (chunks.length === 0) return "No relevant memory found.";
    return chunks
      .map((c) => `[${c.kind || "memory"} | id:${c.memoryId}] ${c.content}`)
      .join("\n---\n");
  }

  if (name === "find_related") {
    if (
      typeof args.memoryId !== "string" ||
      !args.memoryId.trim() ||
      args.memoryId.length > 200
    ) {
      return "Error: find_related requires a non-empty memoryId of at most 200 characters.";
    }
    if (args.rel !== undefined && typeof args.rel !== "string") {
      return "Error: find_related rel must be a string.";
    }
    const relations = await relate(
      args.memoryId,
      patientId,
      args.rel as string | undefined,
    );
    if (relations.length === 0) return "No graph relations found for this memory.";
    return relations.map((r) => `${r.subject} --[${r.predicate}]--> ${r.object}`).join("\n");
  }

  if (name === "remember") {
    if (!Array.isArray(args.events) || args.events.length > 10) {
      return "Error: remember events must be an array with at most 10 items.";
    }

    const validEvents = args.events.every((event) => {
      if (!isRecord(event)) return false;
      if (typeof event.kind !== "string" || !REMEMBER_KINDS.has(event.kind)) return false;
      if (!validBoundedString(event.label, 100)) return false;
      if (!validBoundedString(event.text, 1000)) return false;
      if (event.relations === undefined) return true;
      if (!Array.isArray(event.relations) || event.relations.length > 10) return false;
      return event.relations.every(
        (relation) =>
          isRecord(relation) &&
          validBoundedString(relation.rel, 100) &&
          validBoundedString(relation.toLabel, 100),
      );
    });
    if (!validEvents) {
      return "Error: remember events were invalid.";
    }

    const events = args.events as MemoryEvent[];
    const ids = await capture(events, patientId);
    return `Stored ${ids.length} memory node(s).`;
  }

  return `Unknown tool: ${name}`;
}
