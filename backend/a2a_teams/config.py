"""Shared configuration: ports, team identities, and runtime knobs.

Every team is an independent process. The only thing they share is this
address book (a stand-in for a real service registry) and the trace relay URL.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

HOST = os.getenv("A2A_HOST", "127.0.0.1")
RELAY_PORT = int(os.getenv("RELAY_PORT", "8700"))
RELAY_URL = os.getenv("RELAY_URL", f"http://{HOST}:{RELAY_PORT}")

# Brain mode: mock ($0, deterministic) | ollama ($0, local model) | anthropic (cheap cloud model)
BRAIN = os.getenv("BRAIN", "mock")
ANTHROPIC_MODEL = os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")

# Pacing multiplier for simulated "thinking" time in mock mode, so the live
# animation is watchable. 0 = as fast as possible (tests), 1 = demo speed.
PACE = float(os.getenv("PACE", "1.0"))


@dataclass(frozen=True)
class TeamSpec:
    key: str
    name: str
    port: int
    framework: str
    lead: str
    members: tuple[str, ...]
    color: str

    @property
    def url(self) -> str:
        return f"http://{HOST}:{self.port}"


TEAMS: dict[str, TeamSpec] = {
    "product": TeamSpec(
        key="product",
        name="Product",
        port=8701,
        framework="LangGraph",
        lead="Product Manager",
        members=("Usage Analyst", "Research Analyst"),
        color="#a78bfa",
    ),
    "engineering": TeamSpec(
        key="engineering",
        name="Engineering",
        port=8702,
        framework="CrewAI Flows",
        lead="Eng Manager",
        members=("Tech Lead", "Frontend Dev", "Backend Dev"),
        color="#38bdf8",
    ),
    "qa": TeamSpec(
        key="qa",
        name="QA",
        port=8703,
        framework="LlamaIndex Workflows",
        lead="QA Lead",
        members=("UI Tester", "API Tester", "A11y Tester"),
        color="#34d399",
    ),
    "security": TeamSpec(
        key="security",
        name="Security",
        port=8704,
        framework="Plain Python (no framework)",
        lead="Security Lead",
        members=("AppSec Reviewer",),
        color="#fb7185",
    ),
}

# Teams that boot with the system. Security joins late, on demand.
CORE_TEAMS = ("product", "engineering", "qa")
