import OpenAI from "openai";

let _client: OpenAI | null = null;

export function getClient(): OpenAI {
  const apiKey = process.env.NEBIUS_API_KEY?.trim();
  if (!apiKey) throw new Error("NEBIUS_API_KEY is not set");
  if (!_client) {
    _client = new OpenAI({
      baseURL: process.env.NEBIUS_BASE_URL?.trim() || "https://api.tokenfactory.nebius.com/v1/",
      apiKey,
    });
  }
  return _client;
}

export const MODEL = process.env.NEBIUS_CHAT_MODEL?.trim() || "meta-llama/Llama-3.3-70B-Instruct";
