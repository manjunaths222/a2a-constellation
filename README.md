# A2A Constellation

Multi-agent **teams** that talk to each other only over the **A2A protocol**. Each team is a separate process built on a different open-source framework. An animated UI shows every cross-team message as it happens.

```
            A2A (JSON-RPC + streaming)          A2A                       A2A
  You ─────────────────────▶ Product ─────────────▶ Engineering ─────────────▶ QA
  (relay = human client)     LangGraph               CrewAI Flows     ╲         LlamaIndex Workflows
                             PM + 2 analysts         EM + TL + FE + BE  ╲        Lead + UI/API/A11y testers
                                                                        ╲ A2A
                                                                         ▶ Security (joins at runtime)
                                                                           plain Python, no framework
```

**Use case:** "Add a dark-mode toggle to our app."
1. Product's analysts run in parallel (a LangGraph fan-out), and the PM writes the spec.
2. Product finds a team with the `build-feature` skill by reading Agent Cards, then delegates over A2A.
3. Engineering hits an open product question and sets its task to `input-required`. Product escalates it to you, and your answer resumes both tasks.
4. Engineering's CrewAI flow builds the feature: Tech Lead, then Frontend and Backend in parallel, then integration. It sends the build to whichever team offers `test-build`.
5. QA fans out three test suites (a LlamaIndex Workflow). Round 1 fails a contrast check, the bug report goes back over A2A, Engineering fixes it, and round 2 passes.
6. If a team offering `security-review` has joined, Engineering finds it and gets a sign-off. Nobody was reconfigured.
7. Artifacts flow back up the chain: spec, diff, test report, security review, release notes.

## Run it

```bash
./run.sh                 # installs deps on first run, builds the UI, boots all teams
open http://127.0.0.1:8700
```

Requirements: [uv](https://docs.astral.sh/uv/) and Node 20+. The UI also works with no backend at all, in replay mode.

| Mode | What runs | Cost |
|---|---|---|
| **Replay** (default) | A real recorded trace (`frontend/public/replays/dark-mode.json`), replayed deterministically. Scrub, pause, 0.5×–4×. | $0 |
| **Live · Mock brain** | Real A2A servers and real framework graphs. Each node's "thinking" is deterministic text. | $0 |
| **Live · Ollama** | Same, with a local model (`OLLAMA_MODEL`, default `llama3.2`) | $0 |
| **Live · Haiku 5.5** | Same, with `claude-haiku-5-5`: low effort, short prompts, cached system prompt | about $0.001 per run (estimate; the mock run reports ≈$0.0007) |

Switch the brain per run from the UI. **LLMs are optional**: the LangGraph, CrewAI and LlamaIndex graphs run identically in every mode, and only the leaf "think" call changes (`backend/a2a_teams/brain.py`). If a model call fails, that node falls back to the mock brain and logs it.

In Live mode you can toggle **QA fails once** and **Ask human**, and add or remove the **Security** team while the system is running.

## What is real

- **A2A**: the official `a2a-sdk` 1.3 (protocol v1.0). Each team serves an Agent Card at `/.well-known/agent-card.json` and a JSON-RPC endpoint with streaming. Teams find each other by **skill id**, never by hard-coded URL. The demo exercises task states (`submitted`, `working`, `input-required`, `completed`), multi-turn resume on the same task id, and artifacts with text and JSON data parts.
- **Frameworks**: `langgraph` `StateGraph` (parallel fan-out and join), `crewai` `Flow` (`@start`, `@listen`, `and_`), `llama_index.core.workflow` (`send_event`, `num_workers`, `collect_events`).
- **Processes**: four separate uvicorn processes on ports 8701–8704, supervised by the relay on 8700.
- **Trace**: every A2A request and stream event is traced from the *caller's* side, including the raw payload. Click any wire entry in the UI to see the JSON.

## Layout

```
backend/a2a_teams/
  a2a_kit.py        serve_team · discover(skill) · call_peer (traced streaming client) · TeamExecutor
  brain.py          mock | ollama | anthropic, with per-call cost events
  scenario.py       deterministic content for the mock brain
  relay.py          process supervisor, human gateway, SSE trace hub, run recorder
  teams/            product.py (LangGraph) · engineering.py (CrewAI) · qa.py (LlamaIndex) · security.py (none)
frontend/src/
  lib/store.ts      event-sourced player: state = events.reduce(reduce)
  lib/fx.ts         canvas FX + auto camera, each effect driven by a trace event
  components/       Stage (SVG constellation), ShaderBackground (WebGL), WireLog, Overlays
scripts/smoke.sh    end-to-end check against a running relay
```

## Useful knobs

| Env var | Default | Meaning |
|---|---|---|
| `BRAIN` | `mock` | Default brain when the UI doesn't specify one |
| `PACE` | `1.0` | Simulated thinking time in mock mode. Use `0.1` for fast tests. |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | Model for the anthropic brain |
| `OLLAMA_MODEL` | `llama3.2` | Model for the ollama brain |

Record a new replay: run a scenario in Live mode, then copy `backend/runs/<id>.json` to `frontend/public/replays/dark-mode.json`.

## Adding a team

Write a `TeamExecutor`, give it an `AgentSkill`, add it to `TEAMS` in `config.py` and to `TEAMS` in `frontend/src/lib/layout.ts`. Any team that calls `discover("<your-skill>")` will find it at runtime. The framework inside is your choice.

## License

MIT. See [LICENSE](LICENSE).
