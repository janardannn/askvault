# LLM engineering: caching, retrieval context, reranking and checks

Follows [the RAG engine design](2026-12-27-rag-engine-design.md). Same limits: a static Chrome website, each person's own OpenRouter key, no server.

## Why

The engine finds and reads notes well, but every step of an answer re-sends the whole conversation at full price, sections are embedded without the name of the note they come from, and quotes are only checked in Thorough mode.

## What current guidance says, and where askvault stands

| Practice | Evidence | askvault today |
| --- | --- | --- |
| Split by structure, not by a fixed length | [36 methods compared](https://arxiv.org/abs/2603.06976): grouping paragraphs did best, fixed-length worst | Done: by heading, then paragraph, 450 tokens |
| Little or no overlap | [No measurable benefit](https://arxiv.org/abs/2601.14123) | Only inside sections that are too long. Keep |
| Combine keyword and meaning search | [Anthropic](https://www.anthropic.com/engineering/contextual-retrieval) | Done, merged by rank |
| Let the model decide how to rephrase a search | [Agentic beat a fixed rewriting step by 2.8 NDCG@10 points on average](https://arxiv.org/html/2601.07711v1) | Done: up to 16 steps |
| Give each section its context before embedding | Anthropic: 35% fewer failed searches, 49% with keyword search too | Partly: heading trail, but not the note's name |
| Rerank the candidates | Anthropic: 67% fewer failed searches with all of the above | Missing |
| Prompt caching | [OpenRouter](https://openrouter.ai/docs/guides/best-practices/prompt-caching): cached input costs a tenth on Claude, a quarter to a half on OpenAI | Missing |
| Answers in a fixed form | [OpenRouter](https://openrouter.ai/docs/guides/features/structured-outputs) | Missing: JSON is asked for and repaired |

Anthropic's figures come from its own tests, with context written by a model. They are a reason to try this, not a promise.

## What gets built

1. **Prompt caching in chat.**
   - Each chat sends a random `session_id`, so OpenRouter keeps using the company that already holds the conversation. It must not be derived from the vault or its name.
   - Claude models also need `cache_control: { type: "ephemeral" }` on the request. Qwen models that support it need the mark on the last message. Others cache by themselves.
   - What was already sent must not change between steps. Trimming therefore happens in jumps of a quarter of the budget instead of a little at every step.
   - Thorough mode reads each note once, so there is nothing to reuse. GPT-5.6 and later charge 25% extra to store a prompt, so those requests switch storing off (`prompt_cache_options: { mode: "explicit" }`). The catalogue tells which models those are: OpenAI models with a price for writing to the cache.
2. **Show it.** The cost line of an answer says how much of its input was reused.
3. **Note name in the embedded text.** The title goes in front of the heading trail unless it is already there. Not the folder: moving a folder would re-send everything in it. This ships with the first release, because changing it later makes people pay to send their notes again.
4. **Fixed form for findings.** Thorough mode sends a JSON schema when the catalogue says the model supports `structured_outputs`. A refusal of the schema falls back to today's plain request once and is remembered for the run. The current parser stays, since not every provider keeps to a schema.
5. **Reranking, off by default.** A second model can reorder the best 40 sections. It works with or without search by meaning. Without it, people who don't want to send their whole vault still get better matches for the few sections a question touches.
   - It sends parts of notes to a company, so it needs its own yes that names the companies, and requests are limited to those (`provider.only`, `data_collection`).
   - Left-out folders and filters apply before anything is sent.
   - It gets one try and a short time limit. If it fails, the order stays as it was.
6. **Quote check in chat.** Quotations in an answer are compared with what the tools returned in that chat, using the check Thorough mode already has. One that isn't there is marked, not removed.
7. **Measuring.** `npm run eval` adds mean reciprocal rank, questions that only the note's name can answer, and a column with reranking. Keyword search gets a minimum score in the normal tests.
8. **Choices under Settings, Advanced.** They count from the next question, and only in chats. Anything that is changed in the middle of a chat makes one request cost its full price.

   | Choice | Values | Usual |
   |---|---|---|
   | Reuse text that was already sent | Off, Standard, Longer | Standard |
   | Steps per answer | 8, 16, 32 | 16 |
   | Sections per search | 4, 8, 16 | 8 |
   | Most text sent at once | 16k, 64k, all the model can hold | all it can hold |

   What a provider offers for the first one differs, so the screen says what it means for the chosen model: Claude holds text for 5 minutes or 1 hour, OpenAI from GPT-5.6 on for 30 minutes or 12 hours, Alibaba's Qwen for 5 minutes. Others decide for themselves. "Off" also stops sending the chat's id.

## Left out, and why

- **Context written by a model for every section.** It means one more model call per section over the whole vault. The note's name and headings give much of it for free. Reconsider if the quality test shows a gap.
- **Splitting by meaning, or more overlap.** They cost more and the studies above don't show a gain.
- **Always searching with several rephrasings.** The model already rephrases when it needs to.
- **OpenRouter's response cache.** It would keep whole answers about private notes on OpenRouter's side.

## Done when

- A test shows that each request in a chat starts with exactly what the last one sent, also while trimming.
- A stand-in for OpenRouter shows the right cache settings for Claude, Qwen, OpenAI and other models.
- Nothing from a left-out folder reaches the reranker, and nothing is sent before the person agrees.
- All existing checks and Chrome tests still pass.

Quality with real embeddings and reranking needs a real key, so `npm run eval` is for the owner to run.
