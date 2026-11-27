"""Thin helpers over the official a2a-sdk (v1.x).

- `serve_team`  : expose a team as an A2A server (Agent Card + JSON-RPC).
- `discover`    : find a peer by *skill*, by reading live Agent Cards.
- `call_peer`   : send a streaming A2A message to a peer and trace every hop.
- `TeamExecutor`: base AgentExecutor with task bookkeeping and trace helpers.

Only team leads use these. Agents inside a team never speak A2A.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

import httpx
from fastapi import FastAPI
from google.protobuf.json_format import MessageToDict

from a2a.client import A2ACardResolver, ClientConfig, create_client
from a2a.helpers import new_task, new_text_message, new_text_part
from a2a.server.agent_execution import AgentExecutor, RequestContext
from a2a.server.events import EventQueue
from a2a.server.request_handlers import DefaultRequestHandlerV2
from a2a.server.routes import add_a2a_routes_to_fastapi, create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore, TaskUpdater
from a2a.types import (
    AgentCapabilities,
    AgentCard,
    AgentInterface,
    AgentProvider,
    AgentSkill,
    Message,
    Part,
    Role,
    SendMessageRequest,
    TaskState,
)

from .config import RELAY_URL, TeamSpec
from .trace import emit

# ---------------------------------------------------------------- server side


def build_card(spec: TeamSpec, skills: list[AgentSkill]) -> AgentCard:
    return AgentCard(
        name=f"{spec.name} Team",
        description=(
            f"{spec.name} team led by the {spec.lead}. Internally a {spec.framework} system "
            f"({', '.join(spec.members)}). Exposed to other teams only through A2A."
        ),
        version="1.0.0",
        provider=AgentProvider(organization="A2A Constellation demo", url="http://localhost"),
        supported_interfaces=[AgentInterface(url=f"{spec.url}/", protocol_binding="JSONRPC", protocol_version="1.0")],
        capabilities=AgentCapabilities(streaming=True),
        default_input_modes=["text/plain", "application/json"],
        default_output_modes=["text/plain", "application/json"],
        skills=skills,
    )


def serve_team(spec: TeamSpec, executor: AgentExecutor, skills: list[AgentSkill]) -> FastAPI:
    card = build_card(spec, skills)
    handler = DefaultRequestHandlerV2(executor, InMemoryTaskStore(), card)
    app = FastAPI(title=card.name)
    add_a2a_routes_to_fastapi(
        app,
        agent_card_routes=create_agent_card_routes(card),
        jsonrpc_routes=create_jsonrpc_routes(handler, rpc_url="/"),
    )

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"team": spec.key, "status": "ok"}

    return app


def state_name(state: int) -> str:
    return TaskState.Name(state).removeprefix("TASK_STATE_").lower().replace("_", "-")


def message_text(msg: Message | None) -> str:
    if msg is None:
        return ""
    return "\n".join(p.text for p in msg.parts if p.HasField("text"))


class TeamExecutor(AgentExecutor):
    """Base executor. Subclasses implement `run(job)`."""

    team: str = ""

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        if context.current_task is None:
            await event_queue.enqueue_event(new_task(context.task_id, context.context_id, TaskState.TASK_STATE_SUBMITTED))
        meta = MessageToDict(context.message.metadata) if context.message and context.message.metadata else {}
        from .brain import set_mode

        set_mode(meta.get("run"), meta.get("demo", {}).get("brain"))
        job = Job(
            team=self.team,
            run=meta.get("run"),
            demo=meta.get("demo", {}),
            meta=meta,
            text=context.get_user_input(),
            task_id=context.task_id,
            context_id=context.context_id,
            resumed=context.current_task is not None,
            updater=TaskUpdater(event_queue, context.task_id, context.context_id),
        )
        await self.run(job)

    async def run(self, job: "Job") -> None:  # pragma: no cover - abstract
        raise NotImplementedError

    async def cancel(self, context: RequestContext, event_queue: EventQueue) -> None:
        await TaskUpdater(event_queue, context.task_id, context.context_id).cancel()


@dataclass
class Job:
    team: str
    run: str | None
    demo: dict[str, Any]
    meta: dict[str, Any]
    text: str
    task_id: str
    context_id: str
    resumed: bool
    updater: TaskUpdater

    def _msg(self, text: str) -> Message:
        return new_text_message(text, context_id=self.context_id, task_id=self.task_id)

    async def working(self, text: str) -> None:
        await self.updater.start_work(self._msg(text))

    async def ask(self, question: str) -> None:
        await self.updater.requires_input(self._msg(question))

    async def artifact(self, name: str, text: str, media_type: str = "text/markdown", data: dict | None = None) -> None:
        parts = [new_text_part(text, media_type=media_type)]
        if data is not None:
            from google.protobuf.struct_pb2 import Value

            v = Value()
            v.struct_value.update(data)
            parts.append(Part(data=v, media_type="application/json"))
        await self.updater.add_artifact(parts, name=name)

    async def done(self, text: str) -> None:
        await self.updater.complete(self._msg(text))

    async def fail(self, text: str) -> None:
        await self.updater.failed(self._msg(text))

    def chat(self, frm: str, to: str, text: str, via: str) -> None:
        """Trace a real intra-team handoff (never A2A).

        Call this only where data actually moves between agents, with `text`
        being that data and `via` naming the mechanism that carried it
        (e.g. "LangGraph state", "CrewAI flow state", "LlamaIndex event").
        It is observability only: agents never read these events.
        """
        emit("internal.msg", self.run, team=self.team, frm=frm, to=to, text=text[:280], via=via)


# ---------------------------------------------------------------- client side


async def online_teams() -> list[dict[str, Any]]:
    async with httpx.AsyncClient(timeout=3) as client:
        return (await client.get(f"{RELAY_URL}/api/registry")).json()


async def discover(run: str | None, seeker: str, skill_id: str) -> AgentCard | None:
    """Find a peer that advertises `skill_id`. Reads real Agent Cards over HTTP."""
    entries = await online_teams()
    async with httpx.AsyncClient(timeout=3) as client:
        for entry in entries:
            if entry["key"] == seeker:
                continue
            try:
                card = await A2ACardResolver(client, entry["url"]).get_agent_card()
            except Exception:
                continue
            if any(s.id == skill_id for s in card.skills):
                emit("a2a.discover", run, team=seeker, frm=seeker, to=entry["key"], skill=skill_id, card=MessageToDict(card))
                return card
    emit("a2a.discover", run, team=seeker, frm=seeker, to=None, skill=skill_id, card=None)
    return None


@dataclass
class PeerResult:
    state: str = "unknown"
    task_id: str = ""
    context_id: str = ""
    text: str = ""
    artifacts: list[dict[str, Any]] = field(default_factory=list)


def _team_of(card: AgentCard) -> str:
    return card.name.removesuffix(" Team").lower()


async def call_peer(
    *,
    run: str | None,
    frm: str,
    card: AgentCard,
    text: str,
    meta: dict[str, Any] | None = None,
    task_id: str = "",
    context_id: str = "",
    label: str = "",
) -> PeerResult:
    """Send one A2A streaming message and trace the request and every event."""
    to = _team_of(card)
    msg = Message(
        message_id=str(uuid.uuid4()),
        role=Role.ROLE_USER,
        parts=[new_text_part(text)],
        task_id=task_id,
        context_id=context_id,
        metadata={**(meta or {}), "run": run or ""},
    )
    request = SendMessageRequest(message=msg)
    emit(
        "a2a.request",
        run,
        team=frm,
        frm=frm,
        to=to,
        method="SendStreamingMessage",
        label=label or text.splitlines()[0][:60],
        text=text[:600],
        taskId=task_id or None,
        payload={"jsonrpc": "2.0", "method": "SendStreamingMessage", "params": MessageToDict(request)},
    )

    result = PeerResult(task_id=task_id, context_id=context_id)
    # Long-running tasks stream for minutes; the default HTTP read timeout is too short.
    http = httpx.AsyncClient(timeout=httpx.Timeout(10.0, read=600.0))
    client = await create_client(card, client_config=ClientConfig(streaming=True, httpx_client=http))
    try:
        async for ev in client.send_message(request):
            payload = MessageToDict(ev)
            kind = ev.WhichOneof("payload")
            fields: dict[str, Any] = {"kind": kind}
            if kind == "task":
                result.task_id, result.context_id = ev.task.id, ev.task.context_id
                result.state = state_name(ev.task.status.state)
                fields.update(state=result.state, taskId=ev.task.id)
            elif kind == "status_update":
                su = ev.status_update
                result.task_id, result.context_id = su.task_id, su.context_id
                result.state = state_name(su.status.state)
                txt = message_text(su.status.message)
                if txt:
                    result.text = txt
                fields.update(state=result.state, text=txt, taskId=su.task_id)
            elif kind == "artifact_update":
                art = ev.artifact_update.artifact
                body = "\n".join(p.text for p in art.parts if p.HasField("text"))
                data = next((MessageToDict(p.data) for p in art.parts if p.HasField("data")), None)
                result.artifacts.append({"name": art.name, "text": body, "data": data})
                fields.update(artifact={"name": art.name, "text": body, "data": data}, taskId=ev.artifact_update.task_id)
            elif kind == "message":
                result.text = message_text(ev.message)
                fields.update(text=result.text)
            emit("a2a.event", run, team=to, frm=to, to=frm, payload=payload, **fields)
    finally:
        await client.close()
        await http.aclose()
    return result
