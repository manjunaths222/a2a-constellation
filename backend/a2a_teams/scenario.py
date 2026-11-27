"""Deterministic content for the free 'mock' brain.

Outputs adapt to the feature request: a dark-mode request gets realistic
dark-mode artifacts, anything else gets the same structure filled with the
requested feature.
"""

from __future__ import annotations

import re


def feature_of(request: str) -> str:
    text = request.strip().rstrip(".!")
    text = re.sub(r"^(please\s+)?(add|build|implement|create|ship|make)\s+(an?\s+|the\s+)?", "", text, flags=re.I)
    text = re.sub(r"\s+(to|in|for|on)\s+(our|the|my)\s+(app|product|site|website|platform)$", "", text, flags=re.I)
    return text or "the feature"


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:32] or "feature"


def is_dark(request: str) -> bool:
    return bool(re.search(r"dark|theme", request, re.I))


def camel(text: str) -> str:
    parts = re.findall(r"[a-zA-Z0-9]+", text)
    return "".join(p.capitalize() for p in parts)[:28] or "Feature"


def mock_output(task: str, request: str, context: str = "") -> str:
    f = feature_of(request)
    dark = is_dark(request)
    fn = _TEMPLATES.get(task)
    return fn(f, dark, context) if fn else f"{task}: done for {f}."


# --- Product ---------------------------------------------------------------

def _usage(f, dark, ctx):
    if dark:
        return (
            "Usage signal: 38% of sessions start after 7pm local time; 21% of users run OS dark mode.\n"
            "Support tickets: 47 'too bright' complaints last quarter, top-5 request on the feedback board."
        )
    return f"Usage signal for {f}: requested by 12% of active accounts; ranks top-10 on the feedback board."


def _research(f, dark, ctx):
    if dark:
        return (
            "Competitive scan: 9/10 peer apps ship a theme toggle; 7/10 default to the OS setting.\n"
            "Accessibility: dark palettes must still hit WCAG AA contrast (4.5:1 for body text)."
        )
    return f"Research for {f}: common pattern in peer products; main risk is discoverability."


def _criteria(f, dark, ctx):
    if dark:
        return (
            "# Spec: Dark-mode toggle\n"
            "1. A toggle in Settings > Appearance switches light/dark instantly, no reload.\n"
            "2. The choice persists across sessions on the same device.\n"
            "3. All text meets WCAG AA contrast in both themes.\n"
            "4. Charts and images remain legible in dark theme.\n"
            "Open question: follow the OS setting by default, or manual only?"
        )
    return (
        f"# Spec: {f}\n"
        f"1. Users can access {f} from the main navigation.\n"
        "2. The change persists across sessions.\n"
        "3. Meets WCAG AA and works on mobile.\n"
        "Open question: default on for existing users, or opt-in?"
    )


def _apply_decision(f, dark, ctx):
    decision = ctx.split(":", 1)[-1].strip()
    if dark:
        return f"Spec v2: criterion 5 added. Theme setting offers System, Light, Dark. Default: {decision}."
    return f"Spec v2: open question resolved. {decision}."


def _consult(f, dark, ctx):
    if dark:
        return ("ESCALATE: 21% of users run OS dark mode and 79% don't; the data supports either default. "
                "This is a product judgement for the stakeholder.")
    return f"ESCALATE: usage data for {f} doesn't settle this; needs a stakeholder call."


def _release_notes(f, dark, ctx):
    if dark:
        return (
            "# Release notes: Dark mode\n"
            "- New: Settings > Appearance > Theme (System, Light, Dark).\n"
            "- Defaults to your OS setting; your choice is remembered on this device.\n"
            "- All screens pass WCAG AA contrast in both themes.\n"
            "- Reviewed by QA (2 rounds) and Security (no findings)."
        )
    return f"# Release notes: {f}\n- New: {f}.\n- Verified by QA; reviewed by Security where available."


# --- Engineering -----------------------------------------------------------

def _tech_plan(f, dark, ctx):
    if dark:
        return (
            "Plan: CSS custom properties for theme tokens; a ThemeProvider reads the saved preference;\n"
            "persist to localStorage plus the user profile API. Blocker: the spec leaves the OS-default behaviour open."
        )
    return f"Plan for {f}: feature flag, UI entry point, persistence via profile API. Spec has one open question."


def _frontend(f, dark, ctx):
    if dark:
        return "ThemeProvider + useTheme hook; tokens in :root and [data-theme=dark]; toggle in Settings."
    return f"UI for {f} behind flag `{slug(f)}`; entry point added to navigation."


def _backend(f, dark, ctx):
    if dark:
        return "PATCH /api/me/preferences {theme}; column users.theme ENUM('system','light','dark')."
    return f"PATCH /api/me/preferences {{{slug(f)}: bool}} with migration."


def _integrate(f, dark, ctx):
    return _diff(f, dark, ctx)


def _fix(f, dark, ctx):
    if dark:
        return "Fix: chart axis labels used a hard-coded #333; switched to var(--text-muted). Re-ran snapshots."
    return f"Fix: addressed QA finding for {f}; added regression test."


def _review_fix(f, dark, ctx):
    if dark:
        return "Approved: token swap removes the hard-coded colour; snapshot diff limited to the chart axis."
    return "Approved: fix is scoped to the reported defect and covered by a regression test."


def _diff(f, dark, ctx):
    if dark:
        return """diff --git a/src/theme/ThemeProvider.tsx b/src/theme/ThemeProvider.tsx
new file mode 100644
+export type Theme = 'system' | 'light' | 'dark';
+
+export function ThemeProvider({ children }: { children: React.ReactNode }) {
+  const [theme, setTheme] = useState<Theme>(() => readSavedTheme() ?? 'system');
+  const resolved = useResolvedTheme(theme); // follows prefers-color-scheme for 'system'
+  useEffect(() => {
+    document.documentElement.dataset.theme = resolved;
+    saveTheme(theme); // localStorage + PATCH /api/me/preferences
+  }, [theme, resolved]);
+  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
+}
diff --git a/src/styles/tokens.css b/src/styles/tokens.css
+:root { --bg: #ffffff; --text: #111827; --text-muted: #4b5563; }
+[data-theme='dark'] { --bg: #0b1020; --text: #e5e7eb; --text-muted: #9ca3af; }
diff --git a/src/settings/Appearance.tsx b/src/settings/Appearance.tsx
+<SegmentedControl label="Theme" options={['System', 'Light', 'Dark']} value={theme} onChange={setTheme} />
diff --git a/api/preferences.py b/api/preferences.py
+@router.patch("/me/preferences")
+async def update_preferences(body: Preferences, user=Depends(current_user)):
+    user.theme = body.theme  # 'system' | 'light' | 'dark'
"""
    s = slug(f)
    c = camel(f)
    return f"""diff --git a/src/features/{s}/{c}.tsx b/src/features/{s}/{c}.tsx
new file mode 100644
+export function {c}() {{
+  const enabled = useFlag('{s}');
+  if (!enabled) return null;
+  return <section aria-label="{f}">...</section>;
+}}
diff --git a/api/preferences.py b/api/preferences.py
+    user.{s.replace('-', '_')} = body.{s.replace('-', '_')}
"""


# --- QA --------------------------------------------------------------------

def _test_plan(f, dark, ctx):
    return f"Test plan for {f}: UI snapshots (both states), API contract, accessibility audit. Running in parallel."


def _ui_tests(f, dark, ctx):
    if "FAIL" in ctx:
        return "FAIL 1/14: Dashboard chart axis labels #333 on #0b1020 = 1.9:1 contrast (needs 4.5:1)." if dark else (
            f"FAIL 1/12: {f} entry point overlaps the mobile nav at 375px."
        )
    return "PASS 14/14 UI snapshots (light + dark, desktop + mobile)." if dark else "PASS 12/12 UI checks."


def _api_tests(f, dark, ctx):
    return "PASS 6/6: PATCH /api/me/preferences validates enum, persists, returns 200."


def _a11y_tests(f, dark, ctx):
    if "FAIL" in ctx and dark:
        return "WARN: contrast issue traced to chart component (same as UI finding)."
    return "PASS: axe-core 0 violations; keyboard toggle reachable; focus ring visible in both themes."


def _verdict(f, dark, ctx):
    if "FAIL" in ctx:
        return "Verdict: FAIL. 1 blocking defect. Bug report attached; send a fix and re-request testing."
    return "Verdict: PASS. All suites green. Build approved for release."


# --- Security --------------------------------------------------------------

def _appsec(f, dark, ctx):
    if dark:
        return (
            "AppSec review: PASS, no findings.\n"
            "- Theme value is an enum, validated server-side (no injection path).\n"
            "- localStorage holds only the theme string, no PII or tokens.\n"
            "- No new third-party scripts; CSP unchanged."
        )
    return f"AppSec review for {f}: PASS. Input validated server-side; no new data exposure."


_TEMPLATES = {
    "usage-analysis": _usage,
    "research": _research,
    "acceptance-criteria": _criteria,
    "apply-decision": _apply_decision,
    "consult-escalation": _consult,
    "review-fix": _review_fix,
    "release-notes": _release_notes,
    "tech-plan": _tech_plan,
    "frontend-impl": _frontend,
    "backend-impl": _backend,
    "integrate": _integrate,
    "fix-bug": _fix,
    "test-plan": _test_plan,
    "ui-tests": _ui_tests,
    "api-tests": _api_tests,
    "a11y-tests": _a11y_tests,
    "verdict": _verdict,
    "appsec-review": _appsec,
}
