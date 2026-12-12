"""Review Island browser app. Start with uvicorn app:app from the repository root."""
import json
import os
import re
import sys
import tempfile
import shutil
from uuid import uuid4
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))
from pr_reviewer.config import Settings
from pr_reviewer.ingestion.diff_parser import parse_diff
from pr_reviewer.llm.base import LLMResponse
from pr_reviewer.pipeline.orchestrator import ReviewOrchestrator

app = FastAPI(title="DiffPulse Review Island", docs_url=None, redoc_url=None)
UI = ROOT / "src/pr_reviewer/api/islands"
LOCAL_AI = os.getenv("DIFFPULSE_ENGINE") == "ollama" and not os.getenv("VERCEL")
LIMIT = 240_000


class Submission(BaseModel):
    url: str = Field(default="", max_length=500)
    diff: str = Field(default="", max_length=LIMIT)


class PythonChecks:
    """Bounded advisory rules using the same changed-line context as the AI agents."""
    async def generate(self, prompt, schema):
        agent = prompt.splitlines()[0].split()[-1]
        files = json.loads(prompt.split("Context: ", 1)[1])["files"]
        results = []
        for file in files:
            path = file["path"]
            if not path.endswith(".py"):
                continue
            lines = file["changed_lines"]
            removed = [x["text"].strip() for x in lines if x["kind"] == "removed"]
            for item in lines:
                if item["kind"] != "added":
                    continue
                text = item["text"].strip()
                issue = None
                if agent == "scope_analyst" and re.match(r"(?:breakpoint|pdb\.set_trace)\s*\(", text):
                    issue = ("Debugger left in code", "This line can pause the program and wait for keyboard input. Remove it before release.")
                elif agent == "contract_auditor" and re.match(r"(?:async )?def [a-zA-Z]\w*\(", text):
                    name = text.split("(")[0]
                    if any(old.startswith(name+"(") and old.split(")")[0] != text.split(")")[0] for old in removed):
                        issue = ("Function inputs changed", "Check existing callers against the new parameter list. This change may be intentional.")
                elif agent == "concurrency_guard" and re.match(r"time\.sleep\s*\(", text):
                    issue = ("Blocking delay added", "This pauses the calling thread. If it runs in an async task, use an asynchronous delay.")
                elif agent == "test_gap_finder" and re.match(r"@pytest\.mark\.skip(?:\(|$)|@unittest\.skip\(", text):
                    issue = ("Test disabled", "This check will no longer run. Confirm the reason and plan when to restore it.")
                if issue and len(results) < 30:
                    results.append(dict(agent=agent, path=path, line=item["line"], title=issue[0],
                                        explanation=issue[1], confidence=0.9, evidence=[text]))
        return LLMResponse(content=json.dumps({"findings": results}))


async def github(url):
    match = re.fullmatch(r"https://github\.com/([A-Za-z0-9_-]+)/([A-Za-z0-9_.-]+)/pull/([1-9]\d{0,9})(?:/files)?/?", url)
    if not match or match[2] in (".", ".."):
        raise HTTPException(422, "Enter a public GitHub URL ending in /pull/123.")
    owner, repo, number = match.groups()
    endpoint = f"https://api.github.com/repos/{owner}/{repo}/pulls/{number}"
    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
            async with client.stream("GET", endpoint, headers={"Accept": "application/vnd.github.diff"}) as response:
                response.raise_for_status()
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > LIMIT:
                        raise HTTPException(413, "This PR is too large. Paste a smaller diff.")
    except httpx.HTTPError as exc:
        raise HTTPException(502, "GitHub could not provide this public PR. Try pasting its diff.") from exc
    return data.decode("utf-8", "replace"), f"{owner} · {repo} #{number}"


@app.post("/review")
async def review(body: Submission):
    if bool(body.url) == bool(body.diff):
        raise HTTPException(422, "Provide one PR URL or one diff.")
    diff, label = await github(body.url) if body.url else (body.diff, "Pasted changes")
    try:
        parsed = parse_diff(diff)
    except ValueError as exc:
        raise HTTPException(422, "Invalid unified diff. Include file names and complete hunks.") from exc
    if not parsed.files or not any(f.added_lines for f in parsed.files):
        raise HTTPException(422, "Include a unified diff with at least one added line.")
    if len(parsed.files) > 20 or any(not f.path or f.is_binary for f in parsed.files):
        raise HTTPException(422, "Use up to 20 named text files, without binary patches.")
    if not LOCAL_AI and not any(f.path.endswith(".py") and f.added_lines for f in parsed.files):
        raise HTTPException(422, "The hosted checks need added lines in a Python file.")
    # Never write submitted paths or index the deployed app. A request owns its journal.
    tmp = Path(tempfile.gettempdir()) / ("diffpulse-" + uuid4().hex)
    tmp.mkdir()
    try:
        root = Path(tmp) / "Review"
        root.mkdir()
        settings = Settings(islands_events_dir=Path(tmp)/"events", llm_provider="ollama")
        runner = ReviewOrchestrator(root, None if LOCAL_AI else PythonChecks(), settings)
        result = await runner.review_diff(diff)
        journal = next(settings.islands_events_dir.glob("*.jsonl"))
        events = [dict(json.loads(line), repo=label) for line in journal.read_text(encoding="utf8").splitlines()]
        for event in events:
            if event["island"] == root.name:
                event["island"] = label
        limited = any(len(f.added_lines)+len(f.removed_lines)>50 or any(
            len(line.content)>240 for line in f.added_lines+f.removed_lines) for f in parsed.files)
        return {"events": events, "limited": limited, "findings": len(result.verdict.findings)}

    finally:
        shutil.rmtree(tmp)


@app.get("/")
def home():
    html = (UI/"index.html").read_text(encoding="utf8")
    html = html.replace('<script defer src="map.js"></script>', '<script defer src="/map.js"></script><script defer src="/studio.js"></script>')
    return HTMLResponse(html.replace("<body>", '<body data-engine="'+("ollama" if LOCAL_AI else "rules")+'">'))


@app.get("/{asset}")
def asset_file(asset: str):
    if asset not in {"map.js", "style.css", "studio.js"}:
        raise HTTPException(404)
    return Response((UI/asset).read_bytes(), media_type="text/css" if asset.endswith(".css") else "text/javascript")
