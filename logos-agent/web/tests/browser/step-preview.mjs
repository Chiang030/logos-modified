import { readFile } from "node:fs/promises";

// Real WebGL with a converted STEP fixture; all business APIs are mocked.
export default async function verifyStepPreview(page, origin, stlFixture, screenshot) {
  const mesh = await readFile(stlFixture), requests = [], errors = [];
  let mode = "success", release, uploadedPath;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()); let data = {};
    if (url.pathname === "/api/bootstrap") data = {user:{id:"viewer",name:"STEP 演示",admin:false},csrf:"fixture",version:"test",executionReady:true};
    else if (url.pathname === "/api/projects") data = {projects:[{id:"step",name:"STEP 三维查看",directory:"step"}]};
    else if (url.pathname === "/api/models") data = {models:[],ready:true};
    else if (url.pathname === "/api/sessions") data = {sessions:[]};
    else if (url.pathname === "/api/leaderboards") data = {usage:[],feedback:[]};
    else if (url.pathname === "/api/demos") data = {demos:[]};
    else if (url.pathname === "/api/workspace") data = {managed:false,studies:[]};
    else if (url.pathname === "/api/files") data = {entries:[{name:"board.STP",directory:false,size:1200,modified:1},{name:"bad.step",directory:false,size:10,modified:1}]};
    else if (url.pathname === "/api/upload") {uploadedPath=url.searchParams.get("path");data={ok:true};}
    else if (url.pathname === "/api/cad-preview") {
      const input=request.postDataJSON(); requests.push(input);
      if(input.project!=="step" || !request.headers()["x-csrf-token"]) throw new Error("STEP preview lost auth/project context");
      const current=mode;
      if(current==="hold") await new Promise(resolve=>{release=resolve;});
      try {await route.fulfill(current==="fail" ? {status:415,contentType:"application/json",body:JSON.stringify({error:"STEP 文件未生成完整"})} : {contentType:"model/stl",body:mesh});} catch { /* Cancellation aborts the request. */ }
      return;
    }
    await route.fulfill({contentType:"application/json",body:JSON.stringify(data)});
  });
  const ready = () => page.waitForFunction(()=>{const button=document.querySelector(".model-actions button");return button&&!button.disabled;});
  await page.goto(origin);
  await page.locator(".project-switcher").getByRole("button",{name:"STEP 三维查看"}).click();
  // Uploaded STEP becomes directly clickable, without sending a model task.
  await page.getByLabel("选择附件").setInputFiles({name:"电路板.step",mimeType:"application/octet-stream",buffer:Buffer.from("ISO-10303-21;\nEND-ISO-10303-21;")});
  await page.getByRole("button",{name:"预览附件 电路板.step"}).click(); await ready();
  if(requests.length!==1 || requests[0].path!==uploadedPath) throw new Error("Opening STEP must auto-convert exactly once, including StrictMode");
  if(await page.getByRole("button",{name:"生成 3D 预览",exact:true}).count()) throw new Error("Redundant conversion click remains");
  const canvas=page.locator(".model-viewport canvas"), bounds=await canvas.boundingBox();
  await page.mouse.move(bounds.x+bounds.width*.4,bounds.y+bounds.height*.5);await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*.65,bounds.y+bounds.height*.65,{steps:5});await page.mouse.up();
  await page.mouse.wheel(0,90);await page.getByRole("button",{name:"复位视角"}).click();
  if(screenshot) await page.screenshot({path:screenshot,fullPage:true});
  await page.getByRole("button",{name:"关闭文件预览"}).click();
  // File explorer opens .STP automatically, cancellation aborts and retry works.
  mode="hold";
  const started=page.waitForRequest(request=>new URL(request.url()).pathname==="/api/cad-preview");
  await page.locator(".file-list").getByRole("button",{name:/board.STP/}).click();await started;
  await page.getByRole("button",{name:"取消预览"}).click();
  await page.getByRole("status").filter({hasText:"预览已取消"}).waitFor();
  release(); mode="success";
  await page.getByRole("button",{name:"加载三维预览"}).click();await ready();
  // Invalid STEP stays actionable, rather than rendering an empty success view.
  mode="fail"; await page.locator(".file-list").getByRole("button",{name:/bad.step/}).click();
  await page.getByRole("alert").filter({hasText:"STEP 文件未生成完整"}).waitFor();
  mode="success";await page.getByRole("button",{name:"重试预览"}).click();await ready();
  await page.getByRole("button",{name:"关闭文件预览"}).click();
  if(await page.locator(".model-viewport canvas").count()) throw new Error("Closed preview retained WebGL canvas");
  if(errors.length) throw new Error(errors.join("\n"));
  return {attachmentDirectPreview:true,autoSTP:true,singleInitialConversion:true,orbitZoomReset:true,cancelRetry:true,invalidFileRetry:true,cleanup:true};
}
