"""Product team: a LangGraph system behind one A2A endpoint.

Inside: Usage Analyst and Research Analyst run in parallel, then the Product
Manager synthesises acceptance criteria. Outside: the PM discovers a team with
the `build-feature` skill and delegates over A2A. If Engineering hits a product
question, the PM escalates it to the human (input-required) and resumes the
Engineering task with the answer.
"""

from __future__ import annotations

import operator
from typing import Annotated, Any, TypedDict

from langgraph.graph import END, START, StateGraph

from a2a.types import AgentSkill

from ..a2a_kit import Job, PeerResult, TeamExecutor, call_peer, discover, serve_team
from ..brain import think
from ..config import TEAMS

SPEC = TEAMS["product"]
PM, USAGE, RESEARCH = SPEC.lead, *SPEC.members


class State(TypedDict):
    job: Any
    request: str
    findings: Annotated[list[str], operator.add]
    spec: str


STATE = "LangGraph state"


async def usage_node(s: State) -> dict:
    job: Job = s["job"]
    job.chat("START", USAGE, f"request = {s['request']}", via=STATE)
    out = await think(run=job.run, team="product", agent=USAGE, task="usage-analysis", request=s["request"])
    job.chat(USAGE, PM, out, via=STATE)  # becomes findings[0]
    return {"findings": [out]}


async def research_node(s: State) -> dict:
    job: Job = s["job"]
    job.chat("START", RESEARCH, f"request = {s['request']}", via=STATE)
    out = await think(run=job.run, team="product", agent=RESEARCH, task="research", request=s["request"])
    job.chat(RESEARCH, PM, out, via=STATE)  # becomes findings[1]
    return {"findings": [out]}


async def pm_node(s: State) -> dict:
    job: Job = s["job"]
    spec = await think(
        run=job.run, team="product", agent=PM, task="acceptance-criteria",
        request=s["request"], context="\n".join(s["findings"]),
    )
    return {"spec": spec}


def build_graph():
    g = StateGraph(State)
    g.add_node("usage_analyst", usage_node)
    g.add_node("research_analyst", research_node)
    g.add_node("product_manager", pm_node)
    g.add_edge(START, "usage_analyst")
    g.add_edge(START, "research_analyst")
    g.add_edge("usage_analyst", "product_manager")
    g.add_edge("research_analyst", "product_manager")
    g.add_edge("product_manager", END)
    return g.compile()


GRAPH = build_graph()


class ProductExecutor(TeamExecutor):
    team = "product"

    def __init__(self) -> None:
        # Our task id -> what we need to resume it (request, spec, Engineering's task).
        self.pending: dict[str, dict[str, Any]] = {}

    async def run(self, job: Job) -> None:
        if job.resumed and job.task_id in self.pending:
            return await self._resume(job)

        await job.working("Product team analysing the request")
        state = await GRAPH.ainvoke({"job": job, "request": job.text, "findings": [], "spec": ""})
        spec = state["spec"]
        await job.artifact("spec.md", spec)

        card = await discover(job.run, "product", "build-feature")
        if card is None:
            return await job.done("No engineering team is online.")
        await job.working("Delegating the spec to Engineering over A2A")
        eng = await call_peer(
            run=job.run, frm="product", card=card, meta=job.meta, label="Build: spec.md",
            text=f"Build this feature.\n\n{spec}",
        )
        await self._after_eng(job, card, job.text, spec, eng)

    async def _resume(self, job: Job) -> None:
        p = self.pending.pop(job.task_id)
        await job.working("Applying the human decision")
        await self._answer_eng(job, p, job.text)

    async def _answer_eng(self, job: Job, p: dict[str, Any], answer: str) -> None:
        # The PM folds the decision into the spec; the updated spec is what Engineering receives.
        updated = await think(run=job.run, team="product", agent=PM, task="apply-decision",
                              request=p["request"], context=f"Decision: {answer}")
        eng = await call_peer(
            run=job.run, frm="product", card=p["card"], meta=job.meta, label="Answer: product decision",
            text=f"Product decision: {answer}\n\n{updated}",
            task_id=p["eng"].task_id, context_id=p["eng"].context_id,
        )
        await self._after_eng(job, p["card"], p["request"], p["spec"], eng)

    async def _after_eng(self, job: Job, card, request: str, spec: str, eng: PeerResult) -> None:
        if eng.state == "input-required":
            # Engineering needs a product decision. The PM first asks the Usage
            # Analyst whether the data settles it; only if not does it go to the human.
            pending = {"card": card, "eng": eng, "request": request, "spec": spec}
            job.chat(PM, USAGE, eng.text, via="think() context")
            verdict = await think(
                run=job.run, team="product", agent=USAGE, task="consult-escalation", request=request,
                context=(f"Question from Engineering: {eng.text}\n"
                         "Reply 'DECIDE: <answer>' only if usage data clearly settles it, "
                         "otherwise 'ESCALATE: <one-line reason>'."),
            )
            job.chat(USAGE, PM, verdict, via="think() result")
            if verdict.strip().upper().startswith("DECIDE:"):
                return await self._answer_eng(job, pending, verdict.split(":", 1)[1].strip())
            self.pending[job.task_id] = pending
            return await job.ask(eng.text)

        if eng.state != "completed":
            return await job.fail(f"Engineering ended in state {eng.state}")

        for art in eng.artifacts:
            await job.artifact(art["name"], art["text"], data=art.get("data"))
        notes = await think(
            run=job.run, team="product", agent=PM, task="release-notes", request=request,
            context="\n".join(a["name"] for a in eng.artifacts),
        )
        await job.artifact("release-notes.md", notes)
        await job.done("Shipped. Release notes attached.")


SKILLS = [
    AgentSkill(
        id="define-feature",
        name="Define a feature",
        description="Turns a feature request into a spec with acceptance criteria, then drives delivery.",
        tags=["product", "spec", "prd"],
        examples=["Add a dark-mode toggle to our app"],
    )
]

app = serve_team(SPEC, ProductExecutor(), SKILLS)
