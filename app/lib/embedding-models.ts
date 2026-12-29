/** Models for search by meaning. A short list, because changing it re-sends every note. */

export interface EmbeddingModel {
  id: string;
  label: string;
  maker: string; // not who receives the notes: OpenRouter's list says that
  price: number; // US dollars per million tokens
  note: string;
}

export const EMBEDDING_MODELS: EmbeddingModel[] = [
  { id: "openai/text-embedding-3-small", label: "Text Embedding 3 Small", maker: "OpenAI", price: 0.02, note: "A good default. Cheap and quick." },
  { id: "openai/text-embedding-3-large", label: "Text Embedding 3 Large", maker: "OpenAI", price: 0.13, note: "Finds subtler matches. Uses more space in your database." },
  { id: "baai/bge-m3", label: "BGE M3", maker: "BAAI", price: 0.01, note: "The cheapest. Handles many languages." },
  { id: "google/gemini-embedding-001", label: "Gemini Embedding 001", maker: "Google", price: 0.15, note: "Strong across languages. The most expensive." },
];

export const embeddingModel = (id: string) => EMBEDDING_MODELS.find((m) => m.id === id);

export function embeddingCost(id: string, tokens: number): number | null {
  const model = embeddingModel(id);
  return model ? (tokens / 1_000_000) * model.price : null;
}
