import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyTool } from "../../server/tool-usage.ts";
import { Store } from "../../server/store.ts";
import { Jobs } from "../../server/jobs.ts";
import { Models } from "../../server/models.ts";
import { Meter, csv } from "../../server/usage.ts";

test("engineering tool classification uses explicit routes, never quoted examples or filenames", () => {
  for (const [name,args,expected] of [
    ["simulation",{action:"connect",args:["--solver","fluent"]},["fluid"]],
    ["simulation",{action:"run",args:["--solver=mechanical","case.py"]},["structure"]],
    ["simulation",{action:"launch",args:["mechanical","--installation","id"]},["structure"]],
    ["mcp__kicad__run_drc",{},["circuit"]],
    ["mcp__fluent__run",{},["fluid"]],
    ["bash",{command:"'/opt/ANSYS path/ansys261' -b -np 1"},["structure"]],
    ["bash",{command:"kicad-cli sch erc board.kicad_sch && ngspice -b board.cir"},["circuit"]],
    ["bash",{command:"python3 -m sim run --solver fluent case.py"},["fluid"]],
    ["bash",{command:"uv run sim launch mechanical --installation known"},["structure"]],
    ["bash",{command:'echo "kicad-cli pcb drc board; fluent 3ddp"'},[]],
    ["bash",{command:"echo note # ; fluent 3ddp"},[]],
    ["read",{path:"fluent.py"},[]],
    ["simulation",{action:"help",args:["fluent"]},[]],
    ["software_discover",{product:"mechanical"},[]],
    ["bash",{command:"fluent -version"},[]],
    ["bash",{command:"cd /tmp/case\n/opt/fluent 3ddp -g -i run.jou > run.log 2>&1"},["fluid"]],
    ["bash",{command:"timeout --signal=TERM --kill-after=15s 540s /opt/ansys261 -b -np 1 > solve.log"},["structure"]],
    ["bash",{command:"OMP_NUM_THREADS=1 kicad-cli pcb drc board.kicad_pcb"},["circuit"]],
    ["bash",{command:"python3 - <<'PY'\nprint('fluent is just text')\nPY\nfluent 3ddp -g -i run.jou"},["fluid"]],
    ["bash",{command:"python3 - <<'PY'\nfluent 3ddp\nPY"},[]],
    ["bash",{command:"if false; then\nfluent 3ddp\nfi"},[]],
    ["bash",{command:"exit 0; fluent 3ddp"},[]],
  ] as const) assert.deepEqual(classifyTool(name,args).domains,expected,JSON.stringify(args));
  assert.equal(classifyTool("simulation",{action:"exec",session:"unknown-session"}).unknown,true);
  assert.equal(classifyTool("bash",{command:"python case.py"}).unknown,true);
  assert.equal(classifyTool("bash",{command:"cat <<EOF\nfluent 3ddp\nEOF"}).unknown,true);
  assert.equal(classifyTool("mcp__workbench__execute",{}).unknown,true);
  assert.deepEqual(classifyTool("simulation",{action:"exec",session:"s1"},"mechanical").domains,["structure"]);
  assert.deepEqual(classifyTool("simulation",{action:"exec",session:"s1"},"workbench").domains,[]);
  assert.deepEqual(classifyTool("bash",{command:'python -c "print(\'hello; fluent 3ddp\')"'}).domains,[]);
  assert.deepEqual(classifyTool("bash",{command:'kicad-cli pcb --help'}).domains,[]);
  assert.deepEqual(classifyTool("simulation",{action:"invalid",args:["--solver","fluent"]}).domains,[]);
});

test("usage combines tool counts once per run/call, keeps token sums and CSV, and filters owners/dates", async t => {
  const root=await mkdtemp(join(tmpdir(),"logos-tool-usage-")),store=new Store(join(root,"db"));
  t.after(async()=>{store.close();await rm(root,{recursive:true,force:true});});
  const jobs=new Jobs(store),models=new Models(store,root),meter=new Meter(store);
  const connection=models.save({name:"Fixture",baseUrl:"https://fixture.invalid",protocol:"openai-completions",models:["fixture"],apiKey:"fixture"});
  const user=store.user("owner","Owner"),other=store.user("other","Other"),project=store.createProject(user.id,"Case","case"),session=store.createSession(user.id,project.id);
  jobs.heartbeat(true,"ready");const run=jobs.submit(user.id,project.id,session.id,connection,"fixture","No private data in report","key");
  for(let i=0;i<3;i++){const id=meter.start(run,connection.name,connection.protocol,1);meter.update(id,{input:10,output:2,cacheRead:0,cacheWrite:0,total:12,raw:{}});meter.finish(id,"completed");}
  const event=(type:string,id:string,name:string,args:unknown)=>jobs.event(run.id,{type,tool:{id,name,args,status:type==="tool/completed"?"error":"running"}});
  event("tool/started","mechanical","simulation",{action:"run",args:["--solver","mechanical","case.py"]});
  event("tool/started","mechanical","simulation",{action:"run",args:["--solver","mechanical","case.py"]});
  event("tool/completed","mechanical","simulation",{action:"run",args:["--solver","mechanical","case.py"]});
  event("tool/started","fluid","bash",{command:"fluent 3ddp -g -i run.jou"});
  event("tool/completed","pcb","mcp__kicad__run_drc",{});
  event("tool/started","unknown","bash",{command:"python custom.py"});
  const report=meter.report(0,Date.now()+1000) as {rows:Record<string,unknown>[]};const row=report.rows[0];
  assert.equal(row.calls,3);assert.equal(row.total,36);
  assert.equal(row.structureCalls,1);assert.equal(row.fluidCalls,1);assert.equal(row.circuitCalls,1);assert.equal(row.unclassifiedToolCalls,1);
  assert.match(csv(report.rows),/"structureCalls","fluidCalls","circuitCalls","unclassifiedToolCalls"/);
  assert.deepEqual((meter.report(0,Date.now()+1000,other.id) as {rows:unknown[]}).rows,[]);
  assert.deepEqual((meter.report(Date.now()+1000,Date.now()+2000) as {rows:unknown[]}).rows,[]);
  jobs.finish(run.id,"failed");
  const missing=jobs.submit(user.id,project.id,session.id,connection,"fixture","unrecorded","missing");
  meter.finish(meter.start(missing,connection.name,connection.protocol,1),"failed");
  const incomplete=(meter.report(0,Date.now()+1000) as {rows:Record<string,unknown>[]}).rows[0];
  assert.equal(incomplete.structureCalls,null);assert.equal(incomplete.fluidCalls,null);assert.equal(incomplete.circuitCalls,null);
});
