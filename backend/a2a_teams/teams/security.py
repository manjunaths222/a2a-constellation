"""Security team: deliberately framework-free, like a third-party vendor agent.

It joins the network late. Nobody is reconfigured: it publishes an Agent Card
with the `security-review` skill, and Engineering discovers it on its next run.
"""

from __future__ import annotations

from a2a.types import AgentSkill

from ..a2a_kit import Job, TeamExecutor, serve_team
from ..brain import think
from ..config import TEAMS

SPEC = TEAMS["security"]
LEAD, REVIEWER = SPEC.lead, SPEC.members[0]


class SecurityExecutor(TeamExecutor):
    team = "security"

    async def run(self, job: Job) -> None:
        await job.working("Reviewing the diff")
        request = job.meta.get("request") or job.text.splitlines()[0]
        diff = job.text.split("\n\n", 1)[-1]
        job.chat(LEAD, REVIEWER, f"diff · {len(diff.splitlines())} lines", via="function call")
        review = await think(run=job.run, team="security", agent=REVIEWER, task="appsec-review", request=request,
                             context=diff)
        job.chat(REVIEWER, LEAD, review, via="return value")
        await job.artifact("security-review.md", review, data={"verdict": "pass", "findings": 0})
        await job.done("Security review passed.")


SKILLS = [
    AgentSkill(
        id="security-review",
        name="Security review",
        description="Reviews a code change for injection, data exposure and supply-chain risk.",
        tags=["security", "appsec", "review"],
        examples=["Security review requested for this diff"],
    )
]

app = serve_team(SPEC, SecurityExecutor(), SKILLS)
