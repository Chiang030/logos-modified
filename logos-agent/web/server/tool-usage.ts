import type { Store } from "./store.ts";

export type EngineeringDomain = "structure" | "fluid" | "circuit";
export interface ToolCounts { structureCalls: number | null; fluidCalls: number | null; circuitCalls: number | null; unclassifiedToolCalls: number; }
export interface ToolUsageGroup extends ToolCounts { owner: string; name: string; connection_name: string; model: string; }
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
const ignored = new Set(["help","doctor","ps","discover","probe","verify","check"]);
const actions = new Set(["connect","run","exec","launch","attach","inspect","disconnect","detach"]);
function domain(value: string): EngineeringDomain | undefined {
  const name = value.toLowerCase();
  if (["mechanical","pymechanical","mapdl","pymapdl","calculix","ccx"].includes(name) || /^ansys\d{3}$/.test(name)) return "structure";
  if (["fluent","pyfluent","cfx","cfx5solve","openfoam","simplefoam","pimplefoam","rhosimplefoam"].includes(name)) return "fluid";
  if (["kicad","kicad-cli","ngspice","xyce","ltspice"].includes(name)) return "circuit";
  return undefined;
}
function solverFlag(tokens: string[]): string | undefined {
  const position = tokens.indexOf("--solver");
  return position >= 0 ? tokens[position + 1] : tokens.find(token => token.startsWith("--solver="))?.slice(9);
}
/** Skip only simple Python/cat heredoc bodies; their source is not a shell invocation. */
function shellSource(command: string): string | undefined {
  const lines = command.split(/\r?\n/), result: string[] = [];
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    if (!line.includes("<<")) {result.push(line);continue;}
    const header=/^\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))\s+[^;|&`]*?<<(-?)\s*(?:'([A-Za-z_][A-Za-z_0-9]*)'|"([A-Za-z_][A-Za-z_0-9]*)"|([A-Za-z_][A-Za-z_0-9]*))\s*$/.exec(line);
    const executable=(header?.[1]??header?.[2]??header?.[3]??"").split("/").at(-1)??"";
    if (!header || !/^(?:python[\d.]*|cat|tee)$/.test(executable)) return undefined;
    const delimiter=header[5]??header[6]??header[7]; let ended=false;
    while (++i<lines.length) {
      const candidate=header[4] ? lines[i].replace(/^\t+/,"") : lines[i];
      if (candidate===delimiter) {ended=true;break;}
    }
    if (!ended) return undefined;
    result.push("__unclassified_heredoc__");
  }
  return result.join("\n");
}
function shellCommands(source: string): string[][] | undefined {
  const command=shellSource(source); if (command===undefined) return undefined;
  const commands: string[][] = []; let tokens: string[] = [], token = "", quote = "", active = false;
  if (/[<`]|\$\(|\$\{|\$[A-Za-z_]/.test(command)) return undefined;
  const flush = (): void => { if (active) {tokens.push(token);token="";active=false;} };
  for (let i=0;i<command.length;i++) {
    const char=command[i];
    if (quote) {
      if (quote==='"' && char==='\\' && i+1<command.length && ['"','\\'].includes(command[i+1])) {token+=command[++i];continue;}
      if(char===quote)quote="";else token+=char;continue;
    }
    if(char==="#"&&!active){while(i<command.length&&command[i]!=="\n")i++;flush();if(tokens.length)commands.push(tokens);tokens=[];continue;}
    if(char==='"'||char==="'"){quote=char;active=true;continue;}
    if(char==="\\"){if(i+1>=command.length)return undefined;token+=command[++i];active=true;continue;}
    if(char==='>') {
      flush(); if (tokens.length && /^\d+$/.test(tokens[tokens.length-1])) tokens.pop();
      if(command[i+1]==='>')i++;
      if(command[i+1]==='&'){i+=2;while(i+1<command.length&&/\d/.test(command[i+1]))i++;continue;}
      while(i+1<command.length&&/[ \t]/.test(command[i+1]))i++;
      let delimiter="";
      if(command[i+1]==='"'||command[i+1]==="'")delimiter=command[++i];
      if(delimiter){while(++i<command.length&&command[i]!==delimiter){};if(i===command.length)return undefined;}
      else {while(i+1<command.length&&!/[\s;&|]/.test(command[i+1]))i++;}
      continue;
    }
    if(char===';'||char==='\n'||char==='\r'||command.slice(i,i+2)==='&&'||command.slice(i,i+2)==='||'){
      flush();if(tokens.length)commands.push(tokens);tokens=[];if(char==='&'||char==='|')i++;continue;
    }
    if('|&()'.includes(char))return undefined;
    if(/\s/.test(char)){flush();continue;}
    token+=char;active=true;
  }
  if(quote)return undefined;flush();if(tokens.length)commands.push(tokens);
  if (commands.some(tokens => ["if","then","else","elif","fi","for","while","until","do","done","case","esac","function","eval","exec","source",".","exit","return"].includes(tokens[0]))) return undefined;
  return commands;
}
export interface ClassifiedTool { domains: EngineeringDomain[]; unknown: boolean; }
/** Conservative attribution: never search arbitrary prompt text, filenames or script contents. */
export function classifyTool(name: string, input: unknown, observedSolver?: unknown): ClassifiedTool {
  const args = object(input), result = new Set<EngineeringDomain>();
  if (name === "software_discover" || name === "simulation_discover") return {domains:[],unknown:false};
  if (name === "simulation") {
    const action = String(args.action ?? ""); if (ignored.has(action)) return {domains:[],unknown:false};
    if (!actions.has(action)) return {domains:[],unknown:true};
    const tokens = Array.isArray(args.args) ? args.args.filter((value): value is string => typeof value === "string") : [];
    const selected = solverFlag(tokens) ?? (["launch","attach"].includes(action) ? tokens[0] : undefined);
    const found = (selected ? domain(selected) : undefined) ?? (typeof observedSolver === "string" ? domain(observedSolver) : undefined);
    return {domains:found?[found]:[],unknown:!found};
  }
  const mcp = /^mcp__(.+?)__([^\s]+)$/.exec(name);
  if (mcp) {
    if (/^(?:help|discover|list_tools|ping|health|version)$/.test(mcp[2])) return {domains:[],unknown:false};
    const found = domain(mcp[1]);
    return {domains:found?[found]:[],unknown:!found && /ansys|simulation|workbench/.test(mcp[1])};
  }
  if (name !== "bash") return {domains:[],unknown:false};
  const command = typeof args.command === "string" ? args.command : "";
  // Only inspect the executable at the beginning of simple commands. Quoted
  // Python code, heredocs and shell expansions are deliberately not interpreted.
  const commands = shellCommands(command); if (!commands || !commands.length) return {domains:[],unknown:true};
  let unknown = false;
  for (let tokens of commands) {
    while (tokens.length && /^[A-Za-z_][A-Za-z_0-9]*=/.test(tokens[0])) tokens=tokens.slice(1);
    if (!tokens.length) {unknown=true;continue;}
    let executable = tokens[0].split(/[\\/]/).at(-1)!.replace(/\.exe$/i, "");
    if (executable === "env") { tokens=tokens.slice(1);while(tokens.length&&/^[A-Za-z_][A-Za-z_0-9]*=/.test(tokens[0]))tokens=tokens.slice(1);executable=tokens[0]?.split("/").at(-1)??""; }
    if (executable === "timeout") { let at=1;while(tokens[at]?.startsWith("--")&&tokens[at].includes("="))at++;if(!/^\d+(?:\.\d+)?[smhd]?$/.test(tokens[at]??"")){unknown=true;continue;}tokens=tokens.slice(at+1);executable=tokens[0]?.split("/").at(-1)??""; }
    if (executable === "nohup") {tokens=tokens.slice(1);executable=tokens[0]?.split("/").at(-1)??"";}
    if (!tokens.length) {unknown=true;continue;}
    if (/^python[\d.]*$/i.test(executable) && tokens[1] === "-m" && tokens[2] === "sim") { tokens=tokens.slice(2);executable="sim"; }
    if (executable === "uv" && tokens[1] === "run" && tokens[2] === "sim") { tokens=tokens.slice(2);executable="sim"; }
    if (tokens.slice(1).some(token => ["--help","-h","--version","-version"].includes(token)) || (tokens.length===2 && tokens[1]==="version")) continue;
    if (executable === "sim") {
      const action=tokens.find(value => ["connect","run","exec","launch","attach","inspect","disconnect","detach",...ignored].includes(value));
      if (action && ignored.has(action)) continue;
      if (!action || !actions.has(action)) {unknown=true;continue;}
      const position=action?tokens.indexOf(action):-1;
      const selected=solverFlag(tokens) ?? (action && ["launch","attach"].includes(action) ? tokens[position+1] : undefined),found=selected?domain(selected):undefined;
      if(found)result.add(found);else unknown=true;continue;
    }
    const found = domain(executable); if (found) result.add(found);
    else if (!["echo","printf","pwd","cd","ls","cat","head","tail","stat","test","true","false","mkdir","cp","mv","rm","chmod","wc","du","df","date","grep","rg","sed","awk","find","git","curl","wget","which","command","tar","unzip"].includes(executable.toLowerCase())) unknown = true;
  }
  return {domains:[...result],unknown};
}
interface Tool { id: string; name: string; args?: unknown; solver?: unknown; }
interface RunRow {id:string;owner:string;name:string;connection_name:string;model:string;created:number;started:number|null;}
export function engineeringUsage(store: Store, start: number, end: number, owner: string, model: string): ToolUsageGroup[] {
  if (!store.db.prepare("SELECT name FROM sqlite_master WHERE name='run_events'").get()) return [];
  const runs = store.db.prepare(`SELECT r.id,r.owner,u.name,r.model,r.created,r.started,
    COALESCE((SELECT m.connection_name FROM model_requests m WHERE m.run=r.id ORDER BY m.created LIMIT 1),r.connection) connection_name
    FROM runs r JOIN users u ON u.id=r.owner WHERE r.created>=? AND r.created<? AND (?='' OR r.owner=?) AND (?='' OR r.model=?)`).all(start,end,owner,owner,model,model) as unknown as RunRow[];
  const groups = new Map<string,ToolUsageGroup>();
  const eventRows = store.db.prepare(`SELECT e.run,json_extract(e.payload,'$.type') type,
    json_extract(e.payload,'$.tool.id') id,json_extract(e.payload,'$.tool.name') name,json_extract(e.payload,'$.tool.args') args,
    COALESCE(json_extract(e.payload,'$.tool.output.details.payload.data.solver'),json_extract(e.payload,'$.tool.output.details.payload.data.backend'),json_extract(e.payload,'$.tool.output.details.solver')) solver
    FROM run_events e JOIN runs r ON r.id=e.run
    WHERE r.created>=? AND r.created<? AND (?='' OR r.owner=?) AND (?='' OR r.model=?)
    AND json_extract(e.payload,'$.type') IN ('tool/started','tool/completed','run/settled') ORDER BY e.seq`).all(start,end,owner,owner,model,model) as {run:string;type:string;id:string|null;name:string|null;args:string|null;solver:string|null}[];
  const events = new Map<string,Record<string,unknown>[]>();
  for (const row of eventRows) {
    const list=events.get(row.run)??[];
    let args: unknown; try {args=row.args?JSON.parse(row.args):undefined;} catch {args=undefined;}
    list.push({type:row.type,tool:{id:row.id,name:row.name,args,solver:row.solver}});events.set(row.run,list);
  }
  for (const run of runs) {
    const key = JSON.stringify([run.owner,run.connection_name,run.model]);
    const group = groups.get(key) ?? {owner:run.owner,name:run.name,connection_name:run.connection_name,model:run.model,structureCalls:0,fluidCalls:0,circuitCalls:0,unclassifiedToolCalls:0};
    const tools = new Map<string,Tool>(); let covered = false;
    for (const payload of events.get(run.id) ?? []) {
      if (payload.type === "run/settled") {covered = true;continue;}
      const tool = object(payload.tool); if (typeof tool.id !== "string" || typeof tool.name !== "string") continue;
      covered = true;
      const prior = tools.get(tool.id);
      tools.set(tool.id,{id:tool.id,name:tool.name === "tool" && prior ? prior.name : tool.name,args:tool.args ?? prior?.args,solver:tool.solver ?? prior?.solver});
    }
    if (!covered) {group.structureCalls=null;group.fluidCalls=null;group.circuitCalls=null;}
    for (const tool of tools.values()) {
      const classified = classifyTool(tool.name,tool.args,tool.solver);
      for (const name of classified.domains) { const field = (name + "Calls") as "structureCalls"|"fluidCalls"|"circuitCalls"; if (group[field] !== null) group[field]!++; }
      if (classified.unknown) group.unclassifiedToolCalls++;
    }
    groups.set(key,group);
  }
  return [...groups.values()];
}
