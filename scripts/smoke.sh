#!/usr/bin/env bash
# End-to-end smoke test against a running relay (./run.sh in another terminal,
# ideally with PACE=0.1). Joins Security, runs the scenario, answers the human
# question, and checks the run completed with every expected artifact.
set -euo pipefail
R=${RELAY:-http://127.0.0.1:8700}
curl -sf -XPOST "$R/api/teams/security/join" >/dev/null
RUN=$(curl -sf -XPOST "$R/api/run" -H 'content-type: application/json' -d '{}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["run"])')
echo "run $RUN"
for _ in $(seq 1 120); do
  curl -sf -XPOST "$R/api/reply" -H 'content-type: application/json' -d '{"answer":"Follow the OS setting by default"}' >/dev/null 2>&1 && break
  sleep 0.5
done
for _ in $(seq 1 240); do
  OUT=$(curl -sf "$R/api/runs/$RUN" 2>/dev/null || true)
  [ -n "$OUT" ] && break
  sleep 0.5
done
echo "$OUT" | python3 -c '
import sys, json
d = json.load(sys.stdin); ev = d["events"]
end = [e for e in ev if e["type"] == "run.end"][-1]
names = {e["artifact"]["name"] for e in ev if e.get("kind") == "artifact_update" and e["to"] == "human"}
need = {"spec.md", "change.diff", "test-report.json", "security-review.md", "release-notes.md"}
teams = {e["frm"] for e in ev if e["type"] == "a2a.request"}
assert end["state"] == "completed", end
assert need <= names, f"missing artifacts: {need - names}"
assert {"human", "product", "engineering"} <= teams, teams
a2a = sum(e["type"].startswith("a2a") for e in ev)
print(f"OK  {len(ev)} events, {a2a} A2A, artifacts: {sorted(names)}")
'
