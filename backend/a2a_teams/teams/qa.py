"""QA team: a LlamaIndex Workflow behind one A2A endpoint.

Inside: the QA Lead plans, then UI, API and accessibility testers run in
parallel (fan-out events), and the lead collects their results into a verdict.
Outside: returns a test-report artifact. The demo toggle `qaFailOnce` makes
round 1 fail so the bug loop between Engineering and QA is visible.
"""

from __future__ import annotations

from typing import Any

from llama_index.core.workflow import Context, Event, StartEvent, StopEvent, Workflow, step

from a2a.types import AgentSkill

from ..a2a_kit import Job, TeamExecutor, serve_team
from ..brain import think
from ..config import TEAMS

SPEC = TEAMS["qa"]
LEAD, UI, API, A11Y = SPEC.lead, *SPEC.members
SUITES = [(UI, "ui-tests"), (API, "api-tests"), (A11Y, "a11y-tests")]


class RunSuite(Event):
    agent: str
    task: str
    plan: str


class SuiteResult(Event):
    agent: str
    output: str


class TestWorkflow(Workflow):
    def __init__(self, job: Job, request: str, build: str, fail: bool, **kw: Any) -> None:
        super().__init__(**kw)
        self.job, self.request, self.build, self.fail = job, request, build, fail

    @step
    async def plan(self, ctx: Context, ev: StartEvent) -> RunSuite | None:
        j = self.job
        plan = await think(run=j.run, team="qa", agent=LEAD, task="test-plan", request=self.request,
                           context=self.build)
        for agent, task in SUITES:
            ev = RunSuite(agent=agent, task=task, plan=plan)
            j.chat(LEAD, agent, f"RunSuite(task={task!r})", via="LlamaIndex event")
            ctx.send_event(ev)
        return None

    @step(num_workers=3)
    async def run_suite(self, ev: RunSuite) -> SuiteResult:
        j = self.job
        out = await think(run=j.run, team="qa", agent=ev.agent, task=ev.task, request=self.request,
                          context=f"Plan: {ev.plan}\n{'FAIL' if self.fail else ''}")
        j.chat(ev.agent, LEAD, out, via="LlamaIndex event")  # SuiteResult
        return SuiteResult(agent=ev.agent, output=out)

    @step
    async def verdict(self, ctx: Context, ev: SuiteResult) -> StopEvent | None:
        results = ctx.collect_events(ev, [SuiteResult] * len(SUITES))
        if results is None:
            return None
        summary = await think(run=self.job.run, team="qa", agent=LEAD, task="verdict", request=self.request,
                              context="FAIL" if self.fail else "")
        return StopEvent(result={"summary": summary, "suites": {r.agent: r.output for r in results}})


class QAExecutor(TeamExecutor):
    team = "qa"

    async def run(self, job: Job) -> None:
        attempt = int(job.meta.get("attempt", 1))
        fail = bool(job.demo.get("qaFailOnce", True)) and attempt == 1
        request = job.meta.get("request") or _guess_request(job.text)
        await job.working(f"QA round {attempt}: running suites in parallel")

        out = await TestWorkflow(job, request, job.text, fail, timeout=120).run()
        defects = [v for v in out["suites"].values() if v.startswith("FAIL")]
        data = {
            "verdict": "fail" if defects else "pass",
            "round": attempt,
            "defects": defects,
            "suites": out["suites"],
        }
        lines = [out["summary"], ""] + [f"- {k}: {v}" for k, v in out["suites"].items()]
        await job.artifact("test-report.json", "\n".join(lines), media_type="application/json", data=data)
        await job.done(out["summary"])


def _guess_request(text: str) -> str:
    return "dark mode" if "theme" in text.lower() or "dark" in text.lower() else text.splitlines()[0]


SKILLS = [
    AgentSkill(
        id="test-build",
        name="Test a build",
        description="Runs UI, API and accessibility suites in parallel and returns a verdict with defects.",
        tags=["qa", "testing", "a11y"],
        examples=["Please test this build"],
    )
]

app = serve_team(SPEC, QAExecutor(), SKILLS)
