/** Models that put the best matches first. Only ones that charge by the token: a price per request costs many times more for a few short sections. */

export interface RerankModel {
  id: string;
  label: string;
  maker: string; // not who receives the matches: OpenRouter's list says that
  price: number; // US dollars per million tokens
  note: string;
}

export const RERANK_MODELS: RerankModel[] = [
  { id: "mongodb/rerank-3-lite", label: "Rerank 3 Lite", maker: "VoyageAI", price: 0.02, note: "A good default. Cheap and quick." },
  { id: "cohere/rerank-5-fast", label: "Rerank 5 Fast", maker: "Cohere", price: 0.02, note: "As cheap, and made to answer quickly." },
  { id: "mongodb/rerank-3", label: "Rerank 3", maker: "VoyageAI", price: 0.05, note: "Made to judge better. Costs more." },
  { id: "cohere/rerank-5-pro", label: "Rerank 5 Pro", maker: "Cohere", price: 0.05, note: "Cohere’s more accurate one. Costs more." },
];

export const rerankModel = (id: string) => RERANK_MODELS.find((m) => m.id === id);

// 40 sections of about 450 tokens; most searches send less
const TOKENS = 40 * 450;

/** What one search costs at most: "about $0.0004". Too little for whole cents. */
export function searchPrice(id: string): string {
  const model = rerankModel(id);
  return model ? `about $${((TOKENS / 1_000_000) * model.price).toFixed(4)}` : "an unknown amount";
}
