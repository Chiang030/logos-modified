// Interaction contract: API traffic is mocked; uploads never leave the test browser.
export default async function verifyUnifiedAttachments(page, origin, screenshot) {
  const errors = [], uploads = [], submissions = [];
  let rejectUpload = true, holdUpload = false, releaseUpload;
  page.on("pageerror", error => errors.push(error.message));
  const projects = [{id:"one",name:"Attachment Project",directory:"one"},{id:"two",name:"Other Project",directory:"two"}];
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()); let data = {};
    if(url.pathname === "/api/bootstrap") data={user:{id:"owner",name:"附件测试",admin:false},csrf:"fixture",version:"test",executionReady:true};
    else if(url.pathname === "/api/projects") data={projects};
    else if(url.pathname === "/api/leaderboards") data={usage:[],feedback:[]};
    else if(url.pathname === "/api/demos") data={demos:[]};
    else if(url.pathname === "/api/workspace") data={managed:false,studies:[]};
    else if(url.pathname === "/api/files") data={entries:[]};
    else if(url.pathname === "/api/models") data={models:[{provider:"fixture",id:"vision",name:"Vision"}],ready:true};
    else if(url.pathname === "/api/sessions") data=request.method()==="GET"?{sessions:[]}:{session:{id:"session-"+request.postDataJSON().project,project:request.postDataJSON().project,title:"Attachments"}};
    else if(url.pathname === "/api/events") data={events:[]};
    else if(url.pathname === "/api/runs") data={runs:[],ready:true};
    else if(url.pathname === "/api/upload") {
      uploads.push({project:url.searchParams.get("project"),path:url.searchParams.get("path"),body:request.postData(),csrf:request.headers()["x-csrf-token"]});
      if(holdUpload) await new Promise(resolve=>{releaseUpload=resolve;});
      const failed=rejectUpload; rejectUpload=false;
      try {await route.fulfill({status:failed?503:201,contentType:"application/json",body:JSON.stringify(failed?{error:"fixture upload unavailable"}:{ok:true})});} catch { /* Cancelling a draft aborts the request. */ }
      return;
    } else if(url.pathname === "/api/bridge") {submissions.push(request.postDataJSON());data={run:{id:"run",status:"queued"}};}
    await route.fulfill({contentType:"application/json",body:JSON.stringify(data)});
  });
  await page.goto(origin);
  await page.locator(".project-switcher").getByRole("button",{name:"Attachment Project"}).click();
  if(await page.getByRole("button",{name:"添加附件",exact:true}).count()!==1) throw new Error("Expected one composer attachment action");
  if(await page.getByText("添加视觉附件",{exact:true}).count()) throw new Error("Old separate visual upload still visible");
  // Mixed file drop uses the same path as the single picker; failed documents block Send.
  await page.locator(".logos-shell").evaluate(node=>{
    const canvas=document.createElement("canvas");canvas.width=80;canvas.height=40;canvas.getContext("2d").fillRect(0,0,80,40);
    const png=Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]),c=>c.charCodeAt(0));
    const transfer=new DataTransfer();transfer.items.add(new File([png],"drawing.png",{type:"image/png"}));transfer.items.add(new File(["x,y\n1,2"],"测试 数据.csv",{type:"text/csv"}));
    node.dispatchEvent(new DragEvent("dragenter",{dataTransfer:transfer,bubbles:true,cancelable:true}));
    node.dispatchEvent(new DragEvent("dragover",{dataTransfer:transfer,bubbles:true,cancelable:true}));
    node.dispatchEvent(new DragEvent("drop",{dataTransfer:transfer,bubbles:true,cancelable:true}));
  });
  await page.getByAltText("待发送图片 1").waitFor();
  await page.getByRole("alert").filter({hasText:"fixture upload unavailable"}).waitFor();
  if(!await page.getByRole("button",{name:"Send",exact:true}).isDisabled()) throw new Error("Send allowed a failed attachment");
  await page.getByRole("button",{name:"重试",exact:true}).click();
  await page.getByText("已就绪 · 发送时引用项目文件",{exact:true}).waitFor();
  await page.getByRole("textbox",{name:"Message LOGOS"}).fill("检查图片和数据");
  if (screenshot) await page.screenshot({path:screenshot,fullPage:true});
  const sent=page.waitForRequest(request=>new URL(request.url()).pathname==="/api/bridge");
  await page.getByRole("button",{name:"Send",exact:true}).click();await sent;
  await page.getByAltText("待发送图片 1").waitFor({state:"detached"});
  await page.locator(".logos-file-card").waitFor({state:"detached"});
  if(submissions[0]?.command.images?.length!==1 || !submissions[0].command.text.includes(uploads.at(-1).path)) throw new Error("Mixed attachments not submitted as image and project reference");
  if(uploads.some(item=>item.project!=="one" || item.csrf!=="fixture" || !item.path.startsWith("assets/attachments/"))) throw new Error("Upload lost project or CSRF scope");
  // A document-only draft can be sent without artificial message text.
  await page.getByLabel("选择附件").setInputFiles({name:"specification.txt",mimeType:"text/plain",buffer:Buffer.from("length=1m")});
  await page.getByText("已就绪 · 发送时引用项目文件",{exact:true}).waitFor();
  const documentSent=page.waitForRequest(request=>new URL(request.url()).pathname==="/api/bridge");
  await page.getByRole("button",{name:"Send",exact:true}).click();await documentSent;
  await page.locator(".logos-file-card").waitFor({state:"detached"});
  if(!submissions[1].command.text.includes("specification.txt") || !submissions[1].command.text.includes("请查看所附文件")) throw new Error("File-only submission was lost");
  // Choose ordinary files through the same control, then remove without sending.
  await page.getByLabel("选择附件").setInputFiles({name:"remove.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-fixture")});
  await page.getByRole("button",{name:"移除附件 remove.pdf"}).click();
  if(await page.locator(".logos-file-card").count()) throw new Error("Removal left an attachment");
  // A delayed upload from the old project must never populate the new draft.
  holdUpload=true;
  const requested=page.waitForRequest(request=>new URL(request.url()).pathname==="/api/upload");
  await page.getByLabel("选择附件").setInputFiles({name:"late.step",mimeType:"application/octet-stream",buffer:Buffer.from("ISO-10303-21;")});await requested;
  await page.locator(".project-switcher").getByRole("button",{name:"Other Project"}).click();
  releaseUpload();holdUpload=false;
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  if(await page.locator(".logos-file-card").count()) throw new Error("Old project upload leaked into new draft");
  if(!page.url().startsWith(origin)) throw new Error("Drop navigated browser away");
  if(errors.length) throw new Error(errors.join("\n"));
  return {singleButton:true,mixedDrop:true,uploadRetry:true,projectReferences:true,remove:true,cancelOnProjectChange:true};
}
