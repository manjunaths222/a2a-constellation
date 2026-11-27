"""Relay: process supervisor, human gateway, and trace hub.

  python -m a2a_teams.relay

- Boots each core team as its own process (separate port, separate A2A server).
- Acts as the *human* client: sends your request to whichever team advertises
  `define-feature`, surfaces input-required questions, and resumes the task.
- Ingests trace events from every process, streams them to the UI over SSE,
  and records each run to runs/<id>.json for deterministic, $0 replay.
- Lets the UI add or remove a team at runtime (late-joining Security).
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import sys
import time
import uuid
from pathlib import Path
from typing import Any

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from google.protobuf.json_format import MessageToDict
from pydantic import BaseModel

from a2a.client import A2ACardResolver

from .a2a_kit import call_peer, discover
from .config import CORE_TEAMS, HOST, RELAY_PORT, TEAMS
from .trace import emit

ROOT = Path(__file__).resolve().parent.parent
RUNS = ROOT / "runs"
RUNS.mkdir(exist_ok=True)
DIST = ROOT.parent / "frontend" / "dist"

@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    async def start_all():
        await asyncio.gather(*(_start_team(k) for k in CORE_TEAMS))
        print(f"\n  A2A teams online: {', '.join(cards)}\n  UI: http://{HOST}:{RELAY_PORT}\n", flush=True)

    boot = asyncio.create_task(start_all())
    yield
    boot.cancel()
    for proc in procs.values():
        if proc.returncode is None:
            proc.terminate()


app = FastAPI(title="A2A relay", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

procs: dict[str, asyncio.subprocess.Process] = {}
cards: dict[str, dict[str, Any]] = {}
subscribers: set[asyncio.Queue] = set()
seq = 0
current: dict[str, Any] = {"run": None, "events": [], "task": None, "answer": None}


# ------------------------------------------------------------------ events


def _broadcast(event: dict[str, Any]) -> None:
    global seq
    seq += 1
    event["seq"] = seq
    # Team lifecycle events carry no run id; record them into the active run so
    # a late join replays exactly when it happened.
    active = current["task"] is not None and not current["task"].done()
    if (event.get("run") and event["run"] == current["run"]) or (not event.get("run") and active):
        current["events"].append(event)
    for q in list(subscribers):
        q.put_nowait(event)


@app.post("/events")
async def ingest(request: Request) -> dict[str, bool]:
    _broadcast(await request.json())
    return {"ok": True}


@app.get("/stream")
async def stream() -> StreamingResponse:
    q: asyncio.Queue = asyncio.Queue()
    subscribers.add(q)
    hello = {"type": "hello", "ts": int(time.time() * 1000), "teams": _registry(), "cards": cards}

    async def gen():
        try:
            yield f"data: {json.dumps(hello)}\n\n"
            while True:
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=15)
                    yield f"data: {json.dumps(ev)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            subscribers.discard(q)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


# ------------------------------------------------------------------ teams


def _registry() -> list[dict[str, Any]]:
    return [
        {"key": k, "name": t.name, "url": t.url, "framework": t.framework, "lead": t.lead,
         "members": list(t.members), "color": t.color}
        for k, t in TEAMS.items() if k in cards
    ]


@app.get("/api/registry")
async def registry() -> list[dict[str, Any]]:
    return _registry()


async def _start_team(key: str) -> None:
    spec = TEAMS[key]
    if key in procs and procs[key].returncode is None:
        return
    procs[key] = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "uvicorn", f"a2a_teams.teams.{key}:app",
        "--host", HOST, "--port", str(spec.port), "--log-level", "warning",
        cwd=str(ROOT),
    )
    async with httpx.AsyncClient(timeout=2) as client:
        for _ in range(240):  # CrewAI's first import can take a while
            with contextlib.suppress(Exception):
                card = await A2ACardResolver(client, spec.url).get_agent_card()
                cards[key] = MessageToDict(card)
                emit("team.online", None, team=key, card=cards[key])
                return
            await asyncio.sleep(0.5)
    raise RuntimeError(f"{key} did not come up on {spec.url}")


async def _stop_team(key: str) -> None:
    cards.pop(key, None)
    proc = procs.pop(key, None)
    if proc and proc.returncode is None:
        proc.terminate()
        with contextlib.suppress(Exception):
            await asyncio.wait_for(proc.wait(), 5)
    emit("team.offline", None, team=key)


@app.post("/api/teams/{key}/join")
async def join(key: str) -> dict[str, Any]:
    if key not in TEAMS:
        raise HTTPException(404)
    emit("team.joining", None, team=key)
    await _start_team(key)
    return {"ok": True, "card": cards.get(key)}


@app.post("/api/teams/{key}/leave")
async def leave(key: str) -> dict[str, bool]:
    if key not in TEAMS or key in CORE_TEAMS:
        raise HTTPException(400, "core teams stay online")
    await _stop_team(key)
    return {"ok": True}


# ------------------------------------------------------------------ runs


class RunBody(BaseModel):
    prompt: str = "Add a dark-mode toggle to our app"
    qaFailOnce: bool = True
    askHuman: bool = True
    brain: str = "mock"


class ReplyBody(BaseModel):
    answer: str


async def _drive(run: str, body: RunBody) -> None:
    started = time.time()
    demo = {"qaFailOnce": body.qaFailOnce, "askHuman": body.askHuman, "brain": body.brain}
    emit("run.start", run, team="human", prompt=body.prompt, config=demo)
    try:
        card = await discover(run, "human", "define-feature")
        if card is None:
            raise RuntimeError("no team advertises define-feature")
        meta = {"demo": demo, "request": body.prompt}
        res = await call_peer(run=run, frm="human", card=card, text=body.prompt, meta=meta, label="Feature request")
        while res.state == "input-required":
            loop = asyncio.get_running_loop()
            current["answer"] = loop.create_future()
            emit("human.ask", run, team="human", frm=_team(card), question=res.text, taskId=res.task_id,
                 options=_options(res.text))
            answer = await current["answer"]
            emit("human.reply", run, team="human", answer=answer)
            res = await call_peer(run=run, frm="human", card=card, text=answer, meta=meta, label="Decision",
                                  task_id=res.task_id, context_id=res.context_id)
        emit("run.end", run, team="human", state=res.state, durationMs=int((time.time() - started) * 1000),
             artifacts=[a["name"] for a in res.artifacts])
    except asyncio.CancelledError:
        emit("run.end", run, team="human", state="canceled", durationMs=int((time.time() - started) * 1000))
        raise
    except Exception as exc:
        emit("run.end", run, team="human", state="failed", error=str(exc),
             durationMs=int((time.time() - started) * 1000))
    finally:
        await asyncio.sleep(0.6)  # let late trace events land before saving
        _save(run, body)


def _team(card) -> str:
    return card.name.removesuffix(" Team").lower()


def _options(question: str) -> list[str]:
    q = question.lower()
    if "os setting" in q or "system" in q:
        return ["Follow the OS setting by default", "Manual toggle only"]
    if "opt-in" in q or "default on" in q:
        return ["Default on", "Opt-in"]
    return ["Yes", "No"]


def _save(run: str, body: RunBody) -> None:
    if current["run"] != run:
        return
    out = {"id": run, "prompt": body.prompt, "config": body.model_dump(), "recordedAt": int(time.time() * 1000),
           "cards": cards, "events": current["events"]}
    (RUNS / f"{run}.json").write_text(json.dumps(out, indent=1))


@app.post("/api/run")
async def start_run(body: RunBody) -> dict[str, str]:
    if current["task"] and not current["task"].done():
        current["task"].cancel()
    run = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    current.update(run=run, events=[], answer=None)
    current["task"] = asyncio.create_task(_drive(run, body))
    return {"run": run}


@app.post("/api/reply")
async def reply(body: ReplyBody) -> dict[str, bool]:
    fut = current.get("answer")
    if fut is None or fut.done():
        raise HTTPException(409, "no question is pending")
    fut.set_result(body.answer)
    return {"ok": True}


@app.get("/api/runs")
async def list_runs() -> list[dict[str, Any]]:
    out = []
    for p in sorted(RUNS.glob("*.json"), reverse=True)[:30]:
        with contextlib.suppress(Exception):
            d = json.loads(p.read_text())
            out.append({"id": d["id"], "prompt": d["prompt"], "events": len(d["events"])})
    return out


@app.get("/api/runs/{run_id}")
async def get_run(run_id: str) -> FileResponse:
    p = RUNS / f"{Path(run_id).name}.json"
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "teams": list(cards)}


# ------------------------------------------------------------------ lifecycle


if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="ui")


def main() -> None:
    uvicorn.run(app, host=HOST, port=RELAY_PORT, log_level="warning")


if __name__ == "__main__":
    main()
