"""Engineering team: CrewAI Flows behind one A2A endpoint.

Inside: the Tech Lead plans; Frontend and Backend devs build in parallel; the
Eng Manager integrates a diff. Outside: the Eng Manager asks Product for a
decision (input-required), sends builds to whichever team advertises
`test-build`, loops on bug reports, and, if a team with `security-review`
has joined, gets a security sign-off before shipping.
"""

from __future__ import annotations

import os
from typing import Any

os.environ.setdefault("CREWAI_DISABLE_TELEMETRY", "true")
os.environ.setdefault("CREWAI_TRACING_ENABLED", "false")
os.environ.setdefault("OTEL_SDK_DISABLED", "true")

from crewai.flow.flow import Flow, and_, listen, start  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from a2a.types import AgentSkill  # noqa: E402

from ..a2a_kit import Job, TeamExecutor, call_peer, discover, serve_team  # noqa: E402
from ..brain import think  # noqa: E402
from ..config import TEAMS  # noqa: E402

SPEC = TEAMS["engineering"]
EM, TL, FE, BE = SPEC.lead, *SPEC.members
MAX_QA_ROUNDS = 3


class BuildState(BaseModel):
    request: str = ""
    spec: str = ""
    decision: str = ""
    plan: str = ""
    frontend: str = ""
    backend: str = ""
    diff: str = ""
    fixes: list[str] = []


FLOW = "CrewAI flow state"


class BuildFlow(Flow[BuildState]):
    """Tech plan -> (frontend || backend) -> integrate. Each step reads what the previous one wrote."""

    job: Any = None

    @start()
    async def tech_plan(self):
        j, s = self.job, self.state
        brief = f"spec.md ({s.request}) | decision: {s.decision or 'none needed'}"
        j.chat(EM, TL, brief, via=FLOW)
        s.plan = await think(run=j.run, team="engineering", agent=TL, task="tech-plan", request=s.request,
                             context=f"Spec:\n{s.spec}\nDecision: {s.decision}")
        j.chat(TL, f"{FE}, {BE}", s.plan, via=FLOW)

    @listen(tech_plan)
    async def frontend(self):
        j, s = self.job, self.state
        s.frontend = await think(run=j.run, team="engineering", agent=FE, task="frontend-impl", request=s.request,
                                 context=f"Plan: {s.plan}")
        j.chat(FE, EM, s.frontend, via=FLOW)

    @listen(tech_plan)
    async def backend(self):
        j, s = self.job, self.state
        s.backend = await think(run=j.run, team="engineering", agent=BE, task="backend-impl", request=s.request,
                                context=f"Plan: {s.plan}")
        j.chat(BE, EM, s.backend, via=FLOW)

    @listen(and_(frontend, backend))
    async def integrate(self):
        j, s = self.job, self.state
        s.diff = await think(run=j.run, team="engineering", agent=EM, task="integrate", request=s.request,
                             context=f"Frontend: {s.frontend}\nBackend: {s.backend}")


class FixFlow(Flow[BuildState]):
    """Bug report -> frontend fix -> tech lead review. The reviewed fix is appended to state.fixes."""

    job: Any = None
    bug: str = ""

    @start()
    async def fix(self):
        j, s = self.job, self.state
        j.chat(EM, FE, self.bug, via=FLOW)
        return await think(run=j.run, team="engineering", agent=FE, task="fix-bug", request=s.request, context=self.bug)

    @listen(fix)
    async def review(self, fix_note: str):
        j, s = self.job, self.state
        j.chat(FE, TL, fix_note, via=FLOW)
        verdict = await think(run=j.run, team="engineering", agent=TL, task="review-fix", request=s.request,
                              context=f"Bug: {self.bug}\nFix: {fix_note}")
        j.chat(TL, EM, verdict, via=FLOW)
        s.fixes.append(fix_note)


def _quiet(flow_cls: type[Flow]) -> Flow:
    # CrewAI prints rich panels for every flow event; keep the server log readable.
    return flow_cls(suppress_flow_events=True)


class EngineeringExecutor(TeamExecutor):
    team = "engineering"

    def __init__(self) -> None:
        self.pending: dict[str, BuildState] = {}

    async def run(self, job: Job) -> None:
        if job.resumed and job.task_id in self.pending:
            state = self.pending.pop(job.task_id)
            state.decision = _decision(job.text)
            return await self._build(job, state)

        state = BuildState(request=job.meta.get("request") or _request_from(job.text), spec=job.text)
        await job.working("Engineering reviewing the spec")
        # The EM reads the spec itself; an open product question blocks planning.
        if job.demo.get("askHuman", True) and "open question" in job.text.lower():
            self.pending[job.task_id] = state
            return await job.ask(_question(job.text))
        await self._build(job, state)

    async def _build(self, job: Job, state: BuildState) -> None:
        await job.working("Building")
        flow = _quiet(BuildFlow)
        flow.job = job
        await flow.kickoff_async(inputs=state.model_dump())
        state = flow.state
        await job.artifact("change.diff", state.diff, media_type="text/x-diff")

        qa = await discover(job.run, "engineering", "test-build")
        report = None
        for attempt in range(1, MAX_QA_ROUNDS + 1):
            if qa is None:
                break
            await job.working(f"QA round {attempt}")
            res = await call_peer(
                run=job.run, frm="engineering", card=qa, label=f"Test build · round {attempt}",
                meta={**job.meta, "attempt": attempt},
                text=_test_request(attempt, state),
            )
            report = next((a for a in res.artifacts if a["name"] == "test-report.json"), None)
            verdict = (report or {}).get("data", {}).get("verdict", "pass")
            if verdict == "pass":
                break
            bug = (report or {}).get("data", {}).get("defects", ["unspecified defect"])[0]
            fix = _quiet(FixFlow)
            fix.job, fix.bug = job, bug
            await fix.kickoff_async(inputs=state.model_dump())
            state = fix.state

        if report:
            await job.artifact("test-report.json", report["text"], media_type="application/json", data=report.get("data"))

        sec = await discover(job.run, "engineering", "security-review")
        if sec is not None:
            await job.working("Security review")
            res = await call_peer(
                run=job.run, frm="engineering", card=sec, meta=job.meta, label="Review build",
                text=f"Security review requested.\n\n{state.diff[:1500]}",
            )
            for art in res.artifacts:
                await job.artifact(art["name"], art["text"], data=art.get("data"))

        await job.done("Build complete, tested" + (", security-reviewed" if sec else "") + ".")


def _decision(text: str) -> str:
    # Product sends "Product decision: <answer>" followed by the updated spec.
    first = text.splitlines()[0] if text else ""
    return first.split(":", 1)[1].strip() if first.lower().startswith("product decision:") else first


def _test_request(attempt: int, state: BuildState) -> str:
    fixes = "".join(f"\n- fixed: {f}" for f in state.fixes)
    return f"Please test this build (round {attempt}).{fixes}\n\n{state.diff[:1500]}"


def _request_from(spec_text: str) -> str:
    for line in spec_text.splitlines():
        if line.startswith("# Spec:"):
            return line.removeprefix("# Spec:").strip()
    return spec_text.splitlines()[0] if spec_text else ""


def _question(spec_text: str) -> str:
    for line in spec_text.splitlines():
        if line.lower().startswith("open question:"):
            q = line.split(":", 1)[1].strip()
            return q[:1].upper() + q[1:]
    return "The spec has an open question. How should we proceed?"


SKILLS = [
    AgentSkill(
        id="build-feature",
        name="Build a feature",
        description="Implements a spec end to end (frontend + backend), gets it tested, returns a diff.",
        tags=["engineering", "code", "build"],
        examples=["Build this spec: dark-mode toggle"],
    )
]

app = serve_team(SPEC, EngineeringExecutor(), SKILLS)
