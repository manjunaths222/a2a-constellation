"""The 'brain' behind every agent, with three cost tiers.

  mock       $0. Deterministic, scenario-aware outputs with simulated latency.
  ollama     $0. Any local model through Ollama's HTTP API.
  anthropic  Claude Haiku 5.5 by default: short prompts, low effort, a small
             output cap, and a cached system prompt.

Each call emits agent.state (busy/idle) and a cost event, so the UI can show
who is thinking and what the run costs. Mock mode also reports what the same
call would have cost on Haiku, so the cost story stays honest.
"""

from __future__ import annotations

import asyncio
import random

import httpx

from . import scenario
from .config import ANTHROPIC_MODEL, BRAIN, OLLAMA_MODEL, OLLAMA_URL, PACE
from .trace import emit

# Claude Haiku 5.5 list price, USD per token (prompts under 100K tokens).
HAIKU_IN = 0.10 / 1_000_000
HAIKU_OUT = 0.50 / 1_000_000

SYSTEM = (
    "You are one specialist agent inside a software organisation. Teams talk to "
    "each other over the A2A protocol. Reply with the requested artifact only, "
    "concise and concrete, under 180 words, no preamble."
)

_anthropic_client = None

# Brain mode chosen per run by the UI (falls back to the BRAIN env var).
RUN_MODE: dict[str, str] = {}


def set_mode(run: str | None, mode: str | None) -> None:
    if run and mode in ("mock", "ollama", "anthropic"):
        RUN_MODE[run] = mode


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


async def think(
    *,
    run: str | None,
    team: str,
    agent: str,
    task: str,
    request: str,
    context: str = "",
    note: str = "",
) -> str:
    """Produce one agent's output for `task`, emitting trace events around it."""
    emit("agent.state", run, team=team, agent=agent, state="busy", note=note or task)
    prompt = f"Role: {agent} ({team} team)\nTask: {task}\nFeature request: {request}\n{context}".strip()

    mode = RUN_MODE.get(run or "", BRAIN)
    try:
        if mode == "anthropic":
            text, tin, tout, usd = await _anthropic(prompt)
        elif mode == "ollama":
            text, tin, tout, usd = await _ollama(prompt)
        else:
            raise RuntimeError("mock")
    except Exception as exc:  # any failure falls back to the free mock brain
        if mode != "mock":
            emit("log", run, team=team, text=f"{mode} brain failed ({exc.__class__.__name__}); using mock")
        mode = "mock"
        await asyncio.sleep(PACE * random.uniform(0.7, 1.4))
        text = scenario.mock_output(task, request, context)
        tin, tout, usd = _estimate_tokens(SYSTEM + prompt), _estimate_tokens(text), 0.0

    emit(
        "cost",
        run,
        team=team,
        agent=agent,
        mode=mode,
        model=ANTHROPIC_MODEL if mode == "anthropic" else (OLLAMA_MODEL if mode == "ollama" else "mock"),
        tokensIn=tin,
        tokensOut=tout,
        usd=usd,
        estHaikuUsd=tin * HAIKU_IN + tout * HAIKU_OUT,
    )
    emit("agent.state", run, team=team, agent=agent, state="idle", note=_first_line(text))
    return text


def _first_line(text: str) -> str:
    line = next((ln.strip("#*- ").strip() for ln in text.splitlines() if ln.strip()), "")
    return line[:90]


async def _anthropic(prompt: str) -> tuple[str, int, int, float]:
    global _anthropic_client
    import anthropic

    if _anthropic_client is None:
        _anthropic_client = anthropic.AsyncAnthropic()
    resp = await _anthropic_client.messages.create(
        model=ANTHROPIC_MODEL,
        max_tokens=1024,
        system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": prompt}],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("refusal")
    text = "".join(b.text for b in resp.content if b.type == "text").strip()
    u = resp.usage
    cached = getattr(u, "cache_read_input_tokens", 0) or 0
    written = getattr(u, "cache_creation_input_tokens", 0) or 0
    tin = u.input_tokens + cached + written
    usd = u.input_tokens * HAIKU_IN + cached * HAIKU_IN * 0.1 + written * HAIKU_IN * 1.25 + u.output_tokens * HAIKU_OUT
    return text, tin, u.output_tokens, usd


async def _ollama(prompt: str) -> tuple[str, int, int, float]:
    async with httpx.AsyncClient(timeout=120) as client:
        r = await client.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": OLLAMA_MODEL,
                "stream": False,
                "options": {"num_predict": 300},
                "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
            },
        )
        r.raise_for_status()
        data = r.json()
    text = data["message"]["content"].strip()
    return text, data.get("prompt_eval_count", 0), data.get("eval_count", 0), 0.0
