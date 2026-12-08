// Unified attachment behavior with all APIs intercepted; no real uploads/model calls.
export default async function verifyUnifiedUpload(page, origin) {
  const uploads = [], sends = [], errors = [];
  let rejectUpload = false, holdUpload = false, releaseUpload;
  page.on("pageerror", error => errors.push(error.message));
  const projects = [{id:"alpha",name:"Alpha",directory:"alpha"},{id:"beta",name:"Beta",directory:"beta"}];
  await page.route("**/api/**", async route => {
    const request=route.request(), url=new URL(request.url()); let data={};
    if(url.pathname==="/api/bootstrap") data={user:{id:"owner",name:"Attachment Test",admin:false},csrf:"fixture",version:"test",executionReady:true};
    else if(url.pathname==="/api/projects") data={projects};
    else if(url.pathname==="/api/models") data={models:[{provider:"fixture",id:"vision",name:"Vision"}],ready:true};
    else if(url.pathname==="/api/sessions") data=request.method()==="GET"?{sessions:[]}:{session:{id:"session-"+request.postDataJSON().project,project:request.postDataJSON().project,title:"Attachments"}};
    else if(url.pathname==="/api/events") data={events:[]};
    else if(url.pathname==="/api/runs") data={runs:[],ready:true};
    else if(url.pathname==="/api/files") data={entries:[]};
    else if(url.pathname==="/api/workspace") data={managed:false,studies:[]};
    else if(url.pathname==="/api/leaderboards") data={usage:[],feedback:[]};
    else if(url.pathname==="/api/demos") data={demos:[]};
    else if(url.pathname==="/api/upload") {
      uploads.push({project:url.searchParams.get("project"),path:url.searchParams.get("path"),method:request.method(),csrf:request.headers()["x-csrf-token"],body:request.postDataBuffer()});
      if(holdUpload) await new Promise(resolve=>{releaseUpload=resolve;});
      try {await route.fulfill({status:rejectUpload?413:201,contentType:"application/json",body:JSON.stringify(rejectUpload?{error:"测试上传失败"}:{ok:true})});} catch { /* Removed/context-switched draft cancels its fetch. */ }
      return;
    }
    else if(url.pathname==="/api/bridge") {sends.push(request.postDataJSON());data={run:{id:"run-"+sends.length,status:"queued"}};}
    await route.fulfill({contentType:"application/json",body:JSON.stringify(data)});
  });
  await page.goto(origin);
  await page.locator(".project-switcher").getByRole("button",{name:"Alpha",exact:false}).click();
  const button=page.getByRole("button",{name:"添加附件",exact:true});
  await button.waitFor();
  if(await button.count()!==1)throw new Error("Composer must expose exactly one attachment button");
  if(await page.getByText("添加视觉附件",{exact:true}).count())throw new Error("Old duplicate image picker remains visible");
  // The visible button uses a hidden, unrestricted native file chooser.
  const choosing=page.waitForEvent("filechooser");await button.click();
  await (await choosing).setFiles({name:"设计说明.txt",mimeType:"text/plain",buffer:Buffer.from("read this document")});
  await page.locator(".logos-file-card").filter({hasText:"设计说明.txt"}).getByText(/已就绪/).waitFor();
  if(uploads.length!==1 || uploads[0].project!=="alpha" || uploads[0].method!=="PUT" || uploads[0].csrf!=="fixture" || !uploads[0].path.startsWith("assets/attachments/"))throw new Error("File upload lost project scope, CSRF or safe attachment location");
  // Drag mixed image and CAD file into the chat, not into a separate upload panel.
  await page.locator(".logos-shell").evaluate(node=>{
    const canvas=document.createElement("canvas");canvas.width=12;canvas.height=8;canvas.getContext("2d").fillRect(0,0,12,8);
    const bytes=Uint8Array.from(atob(canvas.toDataURL().split(",")[1]),char=>char.charCodeAt(0));
    const transfer=new DataTransfer();transfer.items.add(new File([bytes],"drawing.png",{type:"image/png"}));transfer.items.add(new File(["ISO-10303-21;\nEND-ISO-10303-21;"],"part.step",{type:"application/octet-stream"}));
    node.dispatchEvent(new DragEvent("dragenter",{dataTransfer:transfer,bubbles:true,cancelable:true}));
    node.dispatchEvent(new DragEvent("drop",{dataTransfer:transfer,bubbles:true,cancelable:true}));
  });
  await page.getByAltText("待发送图片 1").waitFor();
  await page.locator(".logos-file-card").filter({hasText:"part.step"}).getByText(/已就绪/).waitFor();
  if(sends.length)throw new Error("Adding attachments must not submit a model task");
  await page.getByRole("textbox",{name:"Message LOGOS"}).fill("请检查附件");
  await page.getByRole("button",{name:"Send",exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('.logos-image-list img')&&!document.querySelector('.logos-file-card'));
  if(sends.length!==1||sends[0].command.images?.length!==1||!sends[0].command.text.includes(uploads[0].path)||!sends[0].command.text.includes(uploads[1].path))throw new Error("Mixed attachments did not reach the message");
  // A failed upload remains actionable and cannot be silently sent as a ready file.
  await page.locator(".project-switcher").getByRole("button",{name:"Beta",exact:false}).click();
  rejectUpload=true;
  await page.getByLabel("选择附件",{exact:true}).setInputFiles({name:"retry.pdf",mimeType:"application/pdf",buffer:Buffer.from("fixture pdf")});
  const failed=page.locator(".logos-file-card").filter({hasText:"retry.pdf"});
  await failed.getByRole("alert").waitFor();
  if(!await page.getByRole("button",{name:"Send",exact:true}).isDisabled())throw new Error("Unready file must block sending");
  rejectUpload=false;await failed.getByRole("button",{name:"重试",exact:true}).click();
  await failed.getByText(/已就绪/).waitFor();
  await failed.getByRole("button",{name:"移除附件 retry.pdf",exact:true}).click();
  await failed.waitFor({state:"detached"});
  // Cancel in-flight upload on project change; its late completion cannot add a new draft.
  holdUpload=true;
  const started=page.waitForRequest(request=>new URL(request.url()).pathname==="/api/upload");
  await page.getByLabel("选择附件",{exact:true}).setInputFiles({name:"slow.txt",mimeType:"text/plain",buffer:Buffer.from("slow")});
  await started;
  await page.locator(".project-switcher").getByRole("button",{name:"Alpha",exact:false}).click();
  releaseUpload();holdUpload=false;
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  if(await page.locator(".logos-file-card").count())throw new Error("Late upload polluted the new project");
  if(errors.length)throw new Error(errors.join("\n"));
  return {singlePicker:true,mixedDrop:true,scopedUpload:true,messageReferences:true,retry:true,lateUploadCancelled:true};
}
