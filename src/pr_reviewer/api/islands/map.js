"use strict";
const $ = (id) => document.getElementById(id);
const canvas = $("map"),
  ctx = canvas.getContext("2d");
const roles = {
  scope_analyst: ["Scope analyst", "#1a7169", "Lookout"],
  contract_auditor: ["Contract auditor", "#815085", "Market"],
  concurrency_guard: ["Concurrency guard", "#a6532c", "Forge"],
  test_gap_finder: ["Test gap finder", "#466ca3", "Mill"],
  critic_synthesizer: ["Critic", "#83681f", "Review HQ"],
};
const agents = Object.keys(roles);
function demo() {
  const events = [];
  const files = [
    "api/orders.py",
    "ingestion/symbols.py",
    "agents/guard.py",
    "tests/test_orders.py",
  ];
  function emit(event, status, agent = "", path = "", extra = {}) {
    const seq = events.length + 1;
    events.push({
      event,
      status,
      agent,
      path,
      island: path.split("/")[0] || "Demo repo",
      repo: "Demo repo",
      seq,
      run_id: "demo",
      timestamp: new Date(1700000000000 + seq * 1050).toISOString(),
      ...extra,
    });
  }
  emit("run_started", "running");
  files.forEach((p, i) =>
    emit("stage_changed", "touched", "", p, {
      symbols: [
        ["submit_order", "lookup"],
        ["map_symbols"],
        ["check_lock"],
        ["test_checkout"],
      ][i],
    }),
  );
  const flags = [];
  agents.slice(0, 4).forEach((a, i) => {
    const p = files[[1, 0, 2, 3][i]];
    emit("agent_moved", "analyzing", a, p, { paths: [p] });
    emit("agent_step", "analyzing", a, p, { step: 1 });
    if (i === 2) {
      emit("stage_changed", "retrying", a, p, { detail: "Model timeout" });
    }
    emit("agent_step", "completed", a, p, {
      step: 1,
      prompt_tokens: 160 + i * 15,
      completion_tokens: 40 + i * 5,
      latency_seconds: 0.24 + i * 0.16,
    });
    if (i === 1 || i === 2) {
      const f = {
        title: i === 1 ? "Order number field renamed" : "Two updates may overwrite each other",
        line: i === 1 ? 18 : 32,
        confidence: i === 1 ? 0.91 : 0.58,
        severity: i === 1 ? "high" : "medium",
        explanation:
          i === 1
            ? "Apps using the old field may stop showing the order number."
            : "If two people save at once, one person’s changes could be lost.",
        evidence: [
          i === 1
            ? "The response now uses order_ref."
            : "The update occurs after the lock block.",
        ],
        finding_id: a + "/0",
      };
      flags.push([a, p, f]);
      emit("finding_raised", "flagged", a, p, f);
    }
    emit("stage_changed", "completed", a, p);
  });
  emit("agent_moved", "analyzing", agents[4]);
  const [a, p, f] = flags[1];
  emit("finding_filtered", "filtered", a, p, {
    ...f,
    reviewer: agents[4],
    detail: "Below confidence threshold",
  });
  const [keptAgent, keptPath, keptFinding] = flags[0];
  emit("finding_kept", "kept", keptAgent, keptPath, {
    ...keptFinding,
    reviewer: agents[4],
    detail:
      "On a changed line, meets the confidence threshold, and includes evidence.",
  });
  emit("stage_changed", "completed", agents[4]);
  emit("run_completed", "completed", "", "", { findings: 1 });
  return events;
}
let source = "demo",
  run = "",
  events = [],
  pos = 0,
  cursor = 0,
  revision = 0,
  due = 0,
  paused = false;
let selection = "hub",
  stage = "Ready",
  repo = "",
  islands,
  villagers,
  markers,
  hitboxes = [];
function projectName(name) {
  return name?.replace(/-[0-9a-f]{40}$/i,"") || "Repository";
}
function area(name) {
  return name === repo ? "Project root" : name;
}
function clearState() {
  pos = 0;
  stage = "Ready";
  repo = "";
  islands = new Map();
  villagers = new Map(
    agents.map((a) => [a, { status: "idle", island: null, steps: new Map() }]),
  );
  markers = new Map();
}
function reset(data = []) {
  events = data;
  due = 0;
  selection = "hub";
  clearState();
  renderPanel();
}
function apply(e) {
  repo = e.repo;
  if (e.path && !islands.has(e.island)) {
    islands.set(e.island, { status: "Touched" });
  }
  const villager = villagers.get(e.agent);
  if (e.event === "agent_moved" && villager) {
    villager.paths = e.paths || [];
    villager.status = "analyzing";
    villager.island = e.path ? e.island : null;

  }
  if (e.event === "stage_changed" && villager) {
    villager.status = e.status;
  }
  if (e.event === "agent_step" && villager) {
    villager.steps.set(e.step, e);
    if (e.status === "analyzing") villager.status = e.status;
  }
  if (e.event === "finding_raised") {
    markers.set(e.finding_id, e);
    if (villager) {
      villager.status = "flagged";
      villager.island = e.island;
    }
  }
  if (e.event === "finding_filtered" || e.event === "finding_kept") {
    markers.set(e.finding_id, { ...markers.get(e.finding_id), ...e });

  }
  if (e.event.startsWith("run_")) stage = e.status;
}
function pausePlayback(value) {
  paused = value;
  $("pause").textContent = paused ? "Resume" : "Pause";
}
function seek(index) {
  pausePlayback(true);
  snapPositions = true;
  const target = Math.max(0, Math.min(events.length, index));
  if (target < pos) clearState();
  while (pos < target) apply(events[pos++]);
  renderPanel();
}
let snapPositions = true;

function usageText(steps) {
  const completed = steps.filter((e) => Number.isFinite(e.latency_seconds));
  if (!completed.length) return "Usage unavailable";
  const tokens = completed.filter(
    (e) =>
      Number.isFinite(e.prompt_tokens) && Number.isFinite(e.completion_tokens),
  );
  const total = tokens.reduce(
    (sum, e) => sum + e.prompt_tokens + e.completion_tokens,
    0,
  );
  const seconds = completed.reduce((sum, e) => sum + e.latency_seconds, 0);
  return (
    (tokens.length
      ? total.toLocaleString() + " tokens"
      : "Tokens unavailable") +
    " · " +
    seconds.toFixed(2) +
    " s"
  );
}
function updateReadouts() {
  $("pause").disabled = pos === events.length && source !== "live";
  $("end").disabled = pos === events.length;
  $("decision").disabled=!events.slice(pos).some(e=>e.event.startsWith("finding_"));
  $("timeline").max = events.length;
  $("timeline").value = pos;
  $("back").disabled = pos === 0;
  $("next").disabled = pos === events.length;
  $("progress").textContent = pos + " / " + events.length + " events";
  const current = events[pos - 1];
  $("metrics").textContent =
    current && Number.isFinite(current.total_tokens)
      ? current.total_tokens.toLocaleString() +
        " tokens · " +
        Number(current.latency_seconds ?? 0).toFixed(2) +
        " s wall time"
      : usageText(
          Array.from(villagers.values()).flatMap((v) =>
            Array.from(v.steps.values()),
          ),
        );
}
function el(tag, text) {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}
function findingLabel(e) {
  if (e.status === "filtered") return "× Dismissed";
  if (e.status === "kept") return "◆ In report";
  return "◇ Pending";
}
function choose(key) {
  pausePlayback(true);
  selection = key;
  renderPanel();
  $("entity").focus({preventScroll:true});
  if(innerWidth<850) $("entity").scrollIntoView({block:"center"});
  if (key.startsWith("f:")) $("summary").scrollIntoView({block: "nearest"});
}
const jobs = {
  scope_analyst: ["Impact", "What else could this change affect?"],
  contract_auditor: ["Compatibility", "Will existing apps still work?"],
  concurrency_guard: ["Timing", "Could simultaneous updates interfere?"],
  test_gap_finder: ["Tests", "Which changes need more testing?"],
  critic_synthesizer: ["Final review", "Which concerns have enough evidence to report?"],
};
const states = {
  idle: "Waiting", analyzing: "Checking", flagged: "Concern raised",
  completed: "Done", degraded: "Incomplete", retrying: "Trying again", failed: "Failed",
};
function explain(f) {
  if (f.status === "kept") return "Included because it concerns a changed line and passed the evidence and confidence checks.";
  if (f.status !== "filtered") return "A reviewer raised this concern. No final decision has been recorded yet.";
  if (f.detail === "Outside changed lines" && f.line == null)
    return "The reviewer did not cite a changed line. The report requires a specific location.";
  return ({
    "Below confidence threshold": "The reviewer was too uncertain to include this in the report.",
    "Missing evidence": "There was no supporting evidence.",
    "Duplicate finding": "Another finding already covers this concern.",
    "Outside changed lines": "The line was outside the proposed changes.",
  })[f.detail] || f.detail || "The final reviewer left this out.";
}

function renderStory(log, finding, agent, land, key, related) {
  const e = log.at(-1);
  const all = [...markers.values()];
  const kept = all.filter(f => f.status === "kept");
  const pending = all.filter(f => f.status === "flagged");
  const dismissed = all.filter(f => f.status === "filtered");
  const done = ["completed", "failed", "degraded"].includes(stage);
  const review = e?.reviewer || e?.agent;
  const job = jobs[review];
  const files = [...new Set(log.filter(item=>item.status==="touched").map(item=>item.path))];
  $("project").textContent=projectName(repo);
  $("fileCount").textContent=files.length+" changed file"+(files.length===1?"":"s");
  $("areas").replaceChildren();
  for(const i of islands.keys()){
    const b=el("button",area(i));
    b.onclick=()=>choose("i:"+i);
    b.setAttribute("aria-pressed",String(selection==="i:"+i));
    $("areas").append(b);
  }
  const count = kept.length + (kept.length === 1 ? " concern" : " concerns");
  let phase = "1 / 3 · Map changes";
  let title = e ? "Finding the parts of the project that changed" : "Waiting for a review";
  let why = "Four specialists check the changes. A final reviewer decides what goes into the report.";
  if (e?.status === "touched") {
    title = "Found a change in " + area(e.island);
    why = e.path;
  }
  if (job) {
    phase = review === agents[4] ? "3 / 3 · Final review" : "2 / 3 · Specialist checks";
    title = job[0] + (review===agents[4] ? " · Checking the evidence" : " · Reviewing the changes");
    why = job[1];
    if (e.status === "retrying") why = "The first attempt had trouble. This reviewer is trying again.";
    if (e.status === "degraded") why = "This check could not finish. Review these changes manually.";
    if (e.event === "stage_changed" && e.status === "completed")
      title = job[0] + " check finished";
  }
  if (e?.finding_id && markers.has(e.finding_id)) {
    const f = markers.get(e.finding_id);
    title = findingLabel(f) + " · " + f.title;
    why = f.status === "flagged" ? f.explanation || explain(f) : explain(f);
  }
  if (done) {
    phase = "3 / 3 · Review complete";
    title = kept.length ? count + " to investigate" : "No concerns in the report";
    why = kept.length ? kept[0].title + " — " + (kept[0].explanation || kept[0].path)
      : "Check the changes yourself before merging. Automated checks can miss problems.";
    if (!kept.length && dismissed.length) {
      title = dismissed.length + (dismissed.length===1?" concern dismissed":" concerns dismissed");
      why = explain(dismissed[0]);
    }
    if (pending.length) {
      title = pending.length+" still awaiting a decision";
      why = "The recording ended before every concern was resolved.";
    }
    if (stage !== "completed") {
      phase = stage === "failed" ? "Review failed" : "Partial review";
      title = "Some checks did not finish";
      why = "Results may be incomplete. Check the agent details and rerun the review.";
    }
  }
  $("phase").textContent = phase;
  $("headline").textContent = title;
  $("why").textContent = why;
  const results = $("results");
  results.replaceChildren(el("p", kept.length + " in report · " + pending.length +
    " pending · " + dismissed.length + " dismissed"));
  for (const f of [...kept, ...pending, ...dismissed]) {
    const b = el("button", "");
    b.className = f.status;
    b.append(el("small", findingLabel(f) + (f.severity ? " · " + f.severity + " severity" : "")), f.title);
    b.setAttribute("aria-pressed", String(f === finding));
    b.onclick = () => choose("f:" + f.finding_id);
    results.append(b);
  }
  const summary = $("summary");
  summary.replaceChildren();
  if (finding) {
    summary.append(el("p", finding.explanation || finding.title), el("p", explain(finding)),
      el("small", (jobs[finding.agent]?.[0] || finding.agent) + " · " + finding.path + (finding.line ? ":" + finding.line : "")));
  } else if (agent) {
    const v = villagers.get(key);
    summary.append(el("p", jobs[key][1]), el("p", (states[v.status] || v.status) +
      (v.paths?.length ? " · "+v.paths.length+" files assigned" : "") + " · " + related.length + " related concerns"));
  } else if (land) {
    summary.append(el("p", area(key) + " · " + related.length + " related concerns. Expand details for files and changed code."));
  } else {
    summary.append(el("p", all.length ? "Choose a concern above to see the evidence and decision." :
      done ? "No concerns were recorded. Check the review status before relying on this result." :
      "Each specialist gets the review batch. Select a station to see its assigned files and activity."));
    const starts=log.filter(item=>item.event==="agent_moved" && agents.includes(item.agent));
    if (starts.length) summary.append(el("h3","Replay a check"));
    for (const start of starts) {
      const b=el("button",jobs[start.agent][0]);
      b.className="chapter";
      b.onclick=()=>{seek(events.indexOf(start)+1);choose("a:"+start.agent);};
      summary.append(b);
    }
  }
  for (const [a, v] of villagers) {
    let b = $("crew").children[agents.indexOf(a)];
    if (!b) {
      b = el("button", "");
      b.style.setProperty("--color", roles[a][1]);
      b.append(el("strong", agents.indexOf(a) + 1), jobs[a][0], el("small", jobs[a][1]), el("em", ""));
      b.onclick = () => choose("a:" + a);
      $("crew").append(b);
    }
    b.lastChild.textContent = done && v.status === "idle" ? "No activity recorded" : states[v.status] || v.status;
    b.classList.toggle("working", !done && review === a);
    b.setAttribute("aria-pressed", String(selection === "a:" + a));
  }
}

function renderPanel() {
  const select = $("entity");
  select.replaceChildren();
  function option(key, name) {
    select.add(new Option(name, key));
  }
  option("hub", "Whole review");
  for (const a of agents) option("a:" + a, roles[a][0]);
  for (const i of islands.keys()) option("i:" + i, area(i));
  for (const [id, finding] of markers) option("f:" + id, finding.title);
  if (![...select.options].some((item) => item.value === selection))
    selection = "hub";
  select.value = selection;
  const log = events.slice(0, pos);
  const key = selection.slice(2);
  const land = selection.startsWith("i:");
  const agent = selection.startsWith("a:");
  const finding = selection.startsWith("f:") ? markers.get(key) : null;
  const areaPaths = new Set(land ? log.filter(e=>e.status==="touched" && e.island===key).map(e=>e.path) : []);
  const relevant = (e) => {
    if (finding) return e.finding_id === key;
    if (land) return (e.island === key && e.path && (e.status === "touched" || e.finding_id)) || e.paths?.some(p=>areaPaths.has(p));
    if (agent) return e.agent === key || e.reviewer === key;
    return true;
  };
  const details = $("details");
  const activeFinding = document.activeElement?.dataset.finding;
  details.replaceChildren();
  function list(title, values) {
    details.append(el("h3", title));
    const ul = el("ul", "");
    for (const value of values.length ? values : ["None yet"]) {
      const li = el("li", "");
      li.append(value);
      ul.append(li);
    }
    details.append(ul);
  }
  const relatedFindings = Array.from(markers.values()).filter(relevant);
  if (agent) {
    const v = villagers.get(key);
    details.append(el("p", roles[key][2] + " · " + v.status));
    details.append(el("p", v.status === "idle" ? "Waiting for review" : "Review batch"));
    list(
      "Agent steps",
      Array.from(v.steps.values()).map(
        (e) => "Step " + e.step + " · " + e.status + " · " + usageText([e]),
      ),
    );
  } else if (land) {
    const pending = relatedFindings.filter(
      (e) => e.status === "flagged",
    ).length;
    const kept = relatedFindings.filter((e) => e.status === "kept").length;
    const filtered = relatedFindings.filter(
      (e) => e.status === "filtered",
    ).length;
    const concluded = ["completed", "degraded", "failed"].includes(stage);
    details.append(
      el(
        "p",
        area(key) + " · " + (concluded ? "Run " + stage : islands.get(key).status),
      ),
    );
    details.append(
      el(
        "p",
        kept + " kept · " + pending + " raised · " + filtered + " filtered",
      ),
    );
    if (kept || pending) {
      const order = ["low", "medium", "high", "critical"];
      const highest = Math.max(
        ...relatedFindings
          .filter((e) => e.status !== "filtered")
          .map((e) => order.indexOf(e.severity)),
      );
      details.append(
        el(
          "p",
          "Highest reported severity · " + (order[highest] || "Unavailable"),
        ),
      );
    }
  } else if (!finding) {
    details.append(el("p", projectName(repo) + " · " + stage));
  }
  if (finding) {
    details.append(el("h3", finding.title));
    list("Finding details", [
      "File · " + finding.path,
      "Line · " + (finding.line ?? "Unavailable"),
      "Confidence · " +
        (Number.isFinite(finding.confidence)
          ? (finding.confidence * 100).toFixed(1).replace(/\.0$/, "") + "%"
          : "Unavailable"),
      "Severity · " + (finding.severity ?? "Not reported"),
      "Decision · " + findingLabel(finding),
    ]);
    const reason =
      (finding.detail === "Outside changed lines" && finding.line == null ? explain(finding) : finding.detail) ||
      (finding.status === "flagged"
        ? "The specialist raised this finding. This event has no critic decision."
        : "This recording has no decision reason.");
    details.append(el("h3", "Critic’s reasoning"), el("p", reason));
    if (finding.explanation)
      details.append(
        el("h3", "Specialist’s explanation"),
        el("p", finding.explanation),
      );
    list(
      "Evidence",
      Array.isArray(finding.evidence) ? finding.evidence.map(String) : [],
    );
  } else {
    const paths = new Set();
    for (const e of log.filter(relevant)) {
      if (e.path && (!land || e.island===key)) paths.add(e.path);
      if (agent) for (const p of e.paths || []) paths.add(p);
    }
    list("Touched files", Array.from(paths));
    list(
      "Changed symbols",
      Array.from(
        new Set(
          log.filter((e) => paths.has(e.path)).flatMap((e) => e.symbols || []),
        ),
      ),
    );
    list(
      "Findings",
      relatedFindings.map((e) => {
        const button = el("button", findingLabel(e) + " · " + e.title);
        button.className = "finding-link";
        button.dataset.finding = e.finding_id;
        button.onclick = () => {
          choose("f:" + e.finding_id);
          $("entity").focus();
        };
        return button;
      }),
    );
    if (activeFinding)
      Array.from(details.querySelectorAll(".finding-link"))
        .find((button) => button.dataset.finding === activeFinding)
        ?.focus();
  }
  list(
    "Recent events",
    log
      .filter(relevant)
      .slice(-8)
      .reverse()
      .map(
        (e) =>
          e.timestamp.slice(11, 19) +
          " · " +
          (e.agent ? roles[e.agent]?.[0] || e.agent : e.event) +
          " · " +
          e.status +
          (e.detail ? " · " + e.detail : ""),
      ),
  );
  renderStory(log, finding, agent, land, key, relatedFindings);
  updateReadouts();
  $("status").textContent =
    (source === "demo" ? "Demo" : source === "review" ? "Review replay" : source === "file" ? "Recording" : "Live") +
    " · " +
    stage;
}
// The scenery is cached. Only the people, signals and water move.
const posts = [[175,145],[725,145],[202,335],[698,335],[450,174]];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const terrain = document.createElement("canvas");
terrain.width = 900;
terrain.height = 480;
let pen = terrain.getContext("2d");
function box(x,y,w,h,color) {
  pen.fillStyle = color;
  pen.fillRect(Math.round(x),Math.round(y),w,h);
}
function oval(x,y,w,h,color) {
  pen.fillStyle = color;
  pen.beginPath();
  pen.ellipse(x,y,w,h,0,0,Math.PI*2);
  pen.fill();
}
function path(points,color,width) {
  pen.beginPath();
  points.forEach(([x,y],i) => i ? pen.lineTo(x,y) : pen.moveTo(x,y));
  if (width) {
    pen.strokeStyle=color;
    pen.lineWidth=width;
    pen.stroke();
  } else {
    pen.fillStyle=color;
    pen.fill();
  }
}
function pine(x,y,s) {
  oval(x,y,13*s,5*s,"#436e4366");
  box(x-3*s,y-16*s,6*s,16*s,"#705031");
  for(let i=0;i<3;i++) {
    const t=y-(7+10*i)*s, r=(15-3*i)*s;
    path([[x-r,t],[x,t-23*s],[x+r,t]],["#20584b","#28715a","#389367"][i]);
    path([[x-r,t],[x,t-23*s],[x-2,t-5*s]],["#33815b","#4d9e61","#81b955"][i]);
  }
}
function town() {
  let seed=77;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  const sea=pen.createLinearGradient(0,0,0,480);
  sea.addColorStop(0,"#267e98");
  sea.addColorStop(1,"#135e7d");
  box(0,0,900,480,sea);
  for(let i=0;i<600;i++) box(rand()*900,rand()*480,4+rand()*24,2,"#9de5dc24");
  const shore=Array.from({length:96},(_,i)=>{
    const t=i*Math.PI/48, r=1+.036*Math.sin(7*t)+rand()*.04;
    return [450+397*r*Math.cos(t),230+192*r*Math.sin(t)];
  });
  pen.lineJoin="round";
  for(const [scale,dy,color] of [[1.085,8,"#32969e"],[1.05,9,"#70cfc1"],[1.018,12,"#e1f4dc"],[1,12,"#ac7849"],[1,5,"#f6d590"],[.962,-1,"#619852"],[.95,-5,"#94bd61"]]) {
    path(shore.map(([x,y])=>[450+(x-450)*scale,230+(y-230)*scale+dy]),color);
  }
  for(let i=0;i<1700;i++){
    const x=rand()*800-400,y=rand()*380-190;
    if((x/365)**2+(y/172)**2<1)
      box(x+450,y+226,2+rand()*5,2,["#709e4f","#b9d776","#aaca60","#e4df86"][i%4]);
  }
  // Roads connect the four workshops to the shared review hall.
  pen.lineCap="round";
  for(const road of [[[175,152],[300,165],[370,226],[450,252],[530,226],[600,165],[725,152]],[[203,336],[301,325],[372,276],[450,252],[528,276],[599,325],[698,336]],[[450,170],[450,410]]]){
    for(const [w,c] of [[25,"#779f4d"],[20,"#c9985b"],[16,"#ebce89"]]) path(road,c,w);
  }
  for(let i=0;i<11;i++){
    box(425,398+6*i,50,6,"#75472d");
    box(425,398+6*i,49,4,"#cd9358");
    if(i%4===0) for(const x of [423,471]){
      box(x,391+6*i,7,13,"#603f33");
      box(x,391+6*i,7,4,"#f7cb80");
    }
  }
  for(const [x,y] of [[270,106],[564,106],[315,356],[525,357]]){
    for(let j=0;j<6;j++){
      box(x+j*10,y,9,36,"#ad7741");
      for(let k=0;k<5;k++) box(x+j*10,y+k*7,7,5,k%2?"#efb54a":"#ffda6b");
    }
    for(let j=0;j<4;j++) box(x+18*j,y+31,5,14,"#875733");
    box(x,y+36,60,4,"#fff0b7");
  }
  for(const [x,y] of [[122,225],[315,76],[560,79],[771,225],[99,276],[797,283],[266,262],[628,260],[355,405],[510,402],[365,135],[510,135],[132,318],[748,320]]) {
    for(let i=0;i<6;i++) pine(x+rand()*41-20,y+6*i,.62+rand()*.47);
  }
  // A stone plinth, timber walls and tiled roofs for each trade.
  posts.forEach(([x,y],i)=>{
    pen.save();
    pen.translate(x,y);
    const ink="#493c39", wood="#885037", light="#ffebbb";
    const roof=["#177065","#804a86","#ac472e","#305e99","#9c442a"][i];
    const tile=["#43baa0","#bb81c2","#ee8351","#69a6db","#e4753b"][i];
    function wall(x,y,w,h){
      box(x-3,y-2,w+6,h+5,ink);
      box(x,y,w,h,light);
      box(x+w-11,y,11,h,"#c99d68");
      for(let j=0;j<=w;j+=w/3) box(x+j-2,y,4,h,wood);
      box(x,y+h-6,w,6,"#90745a");
      box(x,y+4,w,5,wood);
    }
    function tiles(x,y,r,h){
      for(let j=0;j<h;j+=4){
        const w=Math.round((j+5)*r/h);
        box(x-w-3,y+j,2*w+6,6,ink);
        box(x-w,y+j,2*w,4,roof);
        box(x-w,y+j,w,3,tile);
      }
    }
    function windowAt(x,y){
      box(x-6,y-2,13,17,ink);
      box(x-3,y,7,11,"#ffca56");
      box(x-1,y,2,11,wood);
      box(x-5,y+5,11,2,wood);
    }
    oval(4,2,i===4?85:61,15,"#365d4266");
    if(i===0){
      wall(-19,-63,38,63);
      wall(-30,-71,60,27);
      tiles(0,-104,39,34);
      windowAt(-15,-64); windowAt(15,-64);
      box(-31,-47,63,5,ink);
    }else if(i===4){
      wall(-48,-59,96,59);
      tiles(0,-109,55,51);
      for(const side of [-55,55]){
        wall(side-15,-66,30,66);
        tiles(side,-97,24,32);
        windowAt(side,-51);
      }
      windowAt(-23,-41); windowAt(23,-41);
      box(-2,-134,4,30,ink);
      path([[2,-134],[31,-130],[22,-123],[31,-118],[2,-118]],"#ffca4e");
    }else{
      if(i===2) {
        box(23,-87,19,57,ink); box(26,-85,13,49,"#ae6d52");
        box(19,-90,27,8,ink);
      }
      wall(-38,-41,76,41);
      tiles(0,-80,48,41);
      windowAt(-24,-30);windowAt(24,-30);
      if(i===1){
        for(let j=0;j<8;j++) box(-44+j*11,-40,11,10,j%2?light:tile);
      }
      if(i===2){
        box(-57,-15,30,8,ink);box(-49,-7,14,8,ink);
        box(-57,-17,30,3,"#a6b5a6");
      }
    }
    box(-10,-22,20,23,ink);box(-7,-19,14,20,wood);box(2,-10,3,3,"#ffe78b");
    pen.restore();
  });
}
town();
pen=ctx;
let lastFrame = 0;
function draw(now) {
  const dt=Math.min(80,now-lastFrame);
  lastFrame=now;
  const t=reduced.matches || paused ? 0 : now/1000;
  ctx.drawImage(terrain,0,0);
  for(let j=0;j<34;j++) {
    const x=12+(j*139)%866+Math.sin(t+j)*6, y=j%2?21+j%5*6:451+j%5*5;
    box(x,y,13,2,"#9fede4a8"); box(x+13,y-2,6,2,"#9fede4a8");
  }
  // Mill sails turn while the test specialist is checking.
  ctx.save();
  ctx.translate(698,284);
  ctx.rotate(.55+(villagers.get(agents[3]).status==="analyzing"?t*1.6:0));
  for(let j=0;j<4;j++){
    ctx.rotate(Math.PI/2);
    box(0,-2,48,4,"#714b36"); box(15,-11,32,9,"#fff4c6");
    for(let k=0;k<4;k++) box(16+k*9,-11,2,10,"#caa671");
  }
  oval(0,0,6,6,"#5b4138");
  ctx.restore();
  hitboxes=[];
  const current=events[pos-1];
  const active=["failed","completed","degraded"].includes(stage)?null:current?.reviewer||current?.agent;
  agents.forEach((a,i)=>{
    const [x,y]=posts[i], v=villagers.get(a);
    const selected=selection==="a:"+a, working=active===a;
    const color=roles[a][1], key="a:"+a;
    const label=jobs[a][0];
    const complete=v.status==="completed";
    const symbol=complete?" ✓":v.status==="degraded"?" !":working?" …":"";
    const compact=canvas.clientWidth<550;
    if(compact) ctx.font="bold 28px system-ui";
    const title=(i+1)+(compact?"":"  "+label)+symbol;
    ctx.font="bold 16px system-ui";
    const w=Math.ceil(ctx.measureText(title).width)+26;
    ctx.fillStyle=working?"#ffdb79":selected?"#fff5d9":"#173730";
    ctx.strokeStyle=working||selected?"#70462b":"#fff2b2";
    ctx.lineWidth=2;
    ctx.beginPath();ctx.roundRect(x-w/2,y+23,w,compact?42:30,8);ctx.fill();ctx.stroke();
    ctx.fillStyle=working||selected?"#18372e":"#fff9df";
    ctx.textAlign="center";
    ctx.fillText(title,x,y+(compact?54:44));
    hitboxes.push({x,y:y-25,w:Math.max(w/2,66),h:91,key});
  });
  agents.forEach((a,i)=>{
    const v=villagers.get(a), [x,y]=posts[i];
    const home=[450+(i-2)*32,281+Math.abs(i-2)*4];
    const target=v.status==="idle"?home:[x+(i===4?0:i%2?-47:47),y+12];
    v.x??=home[0];v.y??=home[1];
    const rate=snapPositions||reduced.matches||paused?1:Math.min(1,dt*.005*Number($("speed").value));
    v.x+=(target[0]-v.x)*rate;
    v.y+=(target[1]-v.y)*rate;
    const walking=Math.hypot(target[0]-v.x,target[1]-v.y)>3;
    const working=active===a;
    ctx.save();
    ctx.translate(Math.round(v.x),Math.round(v.y));
    oval(0,0,14,4,"#333e3966");
    if(working||selection==="a:"+a){
      ctx.beginPath();ctx.ellipse(0,0,17+Math.sin(t*5),6,0,0,Math.PI*2);
      ctx.strokeStyle="#fff6a3";ctx.lineWidth=3;ctx.stroke();
    }
    const step=walking?Math.sin(t*18)*3:0;
    ctx.translate(0,-Math.abs(step));
    const dark="#363335",coat=roles[a][1];
    box(-8,-6+step,6,7,dark);box(2,-6-step,6,7,dark);
    box(-10,-19,20,15,dark);box(-8,-18,16,12,coat);
    box(-10,-10,20,3,"#784833");box(-2,-10,4,3,"#ffcb58");
    box(-12,-16,5,7,"#ffc18a");box(8,-16,5,7,"#ffc18a");
    box(-9,-30,18,13,dark);box(-6,-27,13,9,"#ffce98");
    box(-3,-25,2,3,dark);box(4,-25,2,3,dark);
    box(-11,-30,22,4,dark);box(-8,-36,16,8,coat);
    box(-5,-38,10,3,coat);box(-7,-32,14,2,"#ffda69");
    if(working){
      const h=-49+Math.sin(t*4)*2;
      path([[-7,h],[0,h+8],[7,h]],"#fff7a4");
      box(-7,h-5,14,5,"#ffe073");
    }
    ctx.restore();
    hitboxes.push({x:v.x,y:v.y-18,w:16,h:21,key:"a:"+a});
  });
  snapPositions=false;
}
function frame(now) {
  if (!paused && pos < events.length && now >= due) {
    const e = events[pos++];
    apply(e);
    renderPanel();
    const next = events[pos];
    const gap = next
      ? Date.parse(next.timestamp) - Date.parse(e.timestamp)
      : 450;
    due =
      now +
      Math.max(e.finding_id ? 3400 : 750, Math.min(1800, gap || 750)) / Number($("speed").value);
  }
  if (snapPositions || now-lastFrame >= 40) draw(now);
  requestAnimationFrame(frame);
}
canvas.onclick = (e) => {
  const r = canvas.getBoundingClientRect(),
    x = (e.clientX - r.left)*900/r.width,
    y = (e.clientY - r.top)*480/r.height;
  const hit = hitboxes
    .slice()
    .reverse()
    .find((b) => Math.abs(b.x - x) < b.w && Math.abs(b.y - y) < b.h);
  if (hit) choose(hit.key);
};
$("entity").onchange = (e) => choose(e.target.value);
$("speed").onchange = () => {
  due = 0;
};
$("pause").onclick = () => {
  paused = !paused;
  $("pause").textContent = paused ? "Resume" : "Pause";
  if (!paused) due = 0;
};
$("timeline").oninput = (e) => seek(Number(e.target.value));
$("decision").onclick = () => {
  const i=events.findIndex((e,i)=>i>=pos && e.event.startsWith("finding_"));
  if(i>=0){seek(i+1);choose("f:"+events[i].finding_id);}
};
$("end").onclick = () => seek(events.length);
$("back").onclick = () => seek(pos - 1);
$("next").onclick = () => seek(pos + 1);
$("restart").onclick = () => {
  paused = false;
  $("pause").textContent = "Pause";
  reset(events);
};
function switchRun(id) {
  revision++;
  run = id;
  cursor = 0;
  reset();
}
$("source").onchange = () => {
  source = $("source").value;
  switchRun("");
  paused = false;
  $("pause").textContent = "Pause";
  $("file").hidden = source !== "file";
  $("runs").hidden = source !== "live";
  if (source === "demo") reset(demo());
  if (source === "live") {
    followLatest = true;
    poll();
  }
};
$("runs").onchange = () => {
  followLatest = !$("runs").value;
  pausePlayback(false);
  switchRun($("runs").value);
  poll();
};
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const version = ++revision;
  try {
    const data = (await file.text())
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    if (
      !data.every(
        (e) =>
          e &&
          typeof e.event === "string" &&
          typeof e.timestamp === "string" &&
          typeof e.path === "string" &&
          typeof e.island === "string" &&
          e.run_id === data[0].run_id &&
          (!e.symbols || Array.isArray(e.symbols)) &&
          (!e.paths || Array.isArray(e.paths)),
      )
    )
      throw Error("Invalid recording");
    if (version === revision) { pausePlayback(false); reset(data); }
  } catch {
    if (version === revision)
      $("status").textContent = "Could not read this JSONL run";
  }
};
let polling = false,
  followLatest = true;
async function get(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw Error(r.status);
  return r.json();
}
async function poll() {
  if (source !== "live" || polling) return;
  polling = true;
  const version = revision;
  try {
    const ids = await get("/islands-data/runs");
    if (version !== revision) return;
    $("runs").replaceChildren(
      new Option("Latest run", ""),
      ...ids.map((id) => new Option(id.slice(0, 8), id)),
    );
    if (!ids.length) {
      $("status").textContent = "Waiting for a recorded run";
      return;
    }
    if (!ids.includes(run) || (followLatest && ids[0] !== run)) {
      run = ids[0];
      cursor = 0;
      reset();
    }
    $("runs").value = followLatest ? "" : run;
    const data = await get("/islands-data/runs/" + run + "?cursor=" + cursor);
    if (version !== revision) return;
    cursor = data.cursor;
    events.push(...data.events);
    updateReadouts();
  } catch {
    if (version === revision)
      $("status").textContent = "Journal unavailable · reconnecting";
  } finally {
    polling = false;
  }
}
if (location.protocol === "file:") {
  const live = $("source").querySelector('[value="live"]');
  live.disabled = true;
  live.textContent = "Live reviews require the server";
}
reset(demo());
setInterval(poll, 850);
requestAnimationFrame(frame);