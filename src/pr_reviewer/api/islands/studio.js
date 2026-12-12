"use strict";
(() => {
  const local = document.body.dataset.engine === "ollama";
  const style = document.createElement("style");
  style.textContent = `
    #launch{padding:16px 3vw;background:#fffdf5;border-bottom:1px solid #d7dbc9}
    #launch form,#launch .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    #launch form{margin:10px 0}
    #launch input,#launch textarea{min-width:180px;flex:1;border:1px solid #95ad9b;border-radius:7px;padding:11px;background:white;color:#193932}
    #launch textarea{font:14px/1.4 monospace;resize:vertical;flex-basis:100%}
    #launch button,#launch select{padding:10px 14px}
    #launch #runReview{background:#166450;color:white;border-color:#166450;font-weight:650}
    #launch small{font-size:13px;color:#445c54}
    #launch #feedback{margin-left:auto;font-weight:600;font-size:14px}
    #launch #feedback.error{color:#a3311c}
    #launch .badge{font-size:12px;border-radius:4px;background:#dceede;color:#195644;padding:4px 9px}
    #launch #exportRun{padding:3px 9px;font-size:13px}
    nav{padding-block:8px}
    @media(max-width:650px){#launch input{flex-basis:100%}#launch #feedback{margin:0}}
  `;
  document.head.append(style);
  const panel=document.createElement("section");
  panel.id="launch";
  panel.innerHTML=`
    <div class="row"><strong>Start a review</strong><span class="badge"></span>
      <span role="status" id="feedback"></span><button id="exportRun" hidden>Save recording</button></div>
    <form>
      <select aria-label="Input type" id="kind"><option value="url">Public GitHub PR</option><option value="diff">Paste a diff</option></select>
      <input id="pr" aria-label="Public pull request URL" required type="url" placeholder="https://github.com/owner/repository/pull/123">
      <textarea id="patch" aria-label="Unified diff" rows="6" maxlength="240000" placeholder="Paste git diff output here" hidden></textarea>
      <button id="runReview">Run review →</button><button type="button" id="sample">Try sample</button>
    </form><small id="scope"></small>`;
  document.querySelector("header").after(panel);
  panel.querySelector(".badge").textContent=local?"Local Ollama":"Python rules · No AI";
  $("scope").textContent=(local?"Ollama reviews the submitted changes. ":"Checks debug stops, changed inputs, blocking delays and skipped tests in Python. ")+
    "Diff only · Up to 20 files, first 50 changes per file, 240 characters per line. Keep secrets out of submissions.";
  $("source").querySelector('[value="live"]').remove();
  const option=new Option("Your latest review","review");
  option.disabled=true;
  $("source").prepend(option);
  $("source").value="demo";
  let last=null;
  const standard=$("source").onchange;
  const questions=agents.map(a=>jobs[a][1]);
  function showReview(){
    source="review";
    ++revision;
    $("file").hidden=true;
    $("source").value="review";
    option.disabled=false;
    if(!local) ["Are there debugger stops?","Did a function’s inputs change?","Were blocking delays added?","Were tests disabled?"].forEach((q,i)=>jobs[agents[i]][1]=q);
    $("crew").replaceChildren();
    pausePlayback(false);
    reset(last.events);
    $("exportRun").hidden=false;
    $("feedback").textContent=(last.limited?"Partial coverage · ":"")+"Review recorded · "+last.findings+" in report";
  }
  $("source").onchange=()=>{
    if($("source").value==="review")return showReview();
    agents.forEach((a,i)=>jobs[a][1]=questions[i]);
    $("crew").replaceChildren();
    $("feedback").textContent="";
    $("exportRun").hidden=true;
    standard();
  };
  $("kind").onchange=()=>{
    const diff=$("kind").value==="diff";
    $("pr").hidden=diff;
    $("pr").required=!diff;
    $("patch").hidden=!diff;
    $("patch").required=diff;
  };
  $("sample").onclick=()=>{
    $("kind").value="diff";
    $("kind").onchange();
    $("patch").value=`diff --git a/orders.py b/orders.py
--- a/orders.py
+++ b/orders.py
@@ -1,2 +1,4 @@
-def submit(order):
+def submit(order, region):
+    breakpoint()
+    time.sleep(2)
     return order
diff --git a/tests/test_orders.py b/tests/test_orders.py
--- a/tests/test_orders.py
+++ b/tests/test_orders.py
@@ -1,2 +1,3 @@
+@pytest.mark.skip("waiting for update")
 def test_submit():
     assert submit(1) == 1`;
    panel.querySelector("form").requestSubmit();
  };
  $("exportRun").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([last.events.map(e=>JSON.stringify(e)).join("\n")+"\n"],{type:"application/x-ndjson"}));
    a.download="diffpulse-"+last.events[0].run_id+".jsonl";
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  };
  panel.querySelector("form").onsubmit=async e=>{
    e.preventDefault();
    if($("runReview").disabled)return;
    const body=$("kind").value==="url"?{url:$("pr").value.trim()}:{diff:$("patch").value};
    const inputs=[...panel.querySelectorAll("form input,form select,form button,textarea"),$("source"),$("file")];
    inputs.forEach(i=>i.disabled=true);
    pausePlayback(true);
    $("feedback").className="";
    $("feedback").textContent="Reviewing changes… The island will replay the result.";
    try{
      const r=await fetch("/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const data=await r.json();
      if(!r.ok)throw Error(typeof data.detail==="string"?data.detail:"Check the input format and size.");
      last=data;
      showReview();
    }catch(err){
      $("feedback").className="error";
      $("feedback").textContent="Review failed. "+(err instanceof SyntaxError?"Server unavailable. Try again.":err.message);
    }finally{inputs.forEach(i=>i.disabled=false);}
  };
})();