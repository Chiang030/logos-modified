// Uses the real application UI with mocked APIs; opening the gallery cannot launch a task.
export default async function verifyDemoNavigation(page, origin, screenshot) {
  const errors=[], mutations=[]; let failCatalog=false, failImport=true;
  const projects=[{id:'existing',name:'已有项目',directory:'existing'}];
  const demos=[{id:'structure',name:'结构 · 钢悬臂梁',summary:'位移与反力验收通过',limits:'梁单元，不是三维实体',prompt:'阅读验证说明后复算'}, {id:'air-pipe',name:'气动 · 低速空气管流',summary:'双网格验证通过',limits:'内部层流，不是翼型',prompt:'检查压降与质量守恒'}, {id:'kicad-led',name:'KiCad · 5V LED 小板',summary:'ERC / DRC / STEP通过',limits:'演示封装，不是量产认证',prompt:'先读取报告'}];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());let data={};
    if(request.method()!=='GET')mutations.push({path:url.pathname,body:request.postDataJSON()});
    if(url.pathname==='/api/bootstrap')data={user:{id:'fixture',name:'算例测试',admin:true},csrf:'test',version:'test',executionReady:true};
    else if(url.pathname==='/api/projects')data={projects};
    else if(url.pathname==='/api/leaderboards')data={usage:[],feedback:[]};
    else if(url.pathname==='/api/workspace')data={managed:false,studies:[]};
    else if(url.pathname==='/api/files')data={entries:[]};
    else if(url.pathname==='/api/models')data={models:[],ready:true};
    else if(url.pathname==='/api/sessions')data={sessions:[]};
    else if(url.pathname==='/api/demos'){
      if(request.method()==='GET'){
        if(failCatalog){failCatalog=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'示例资源暂不可用'})});return;}
        data={demos};
      }else{
        if(failImport){failImport=false;await route.fulfill({status:429,contentType:'application/json',body:JSON.stringify({error:'请稍后再创建'})});return;}
        const project={id:'created',name:'结构 · 钢悬臂梁',directory:'demos/structure-fixture'};projects.push(project);data={project};
      }
    }
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(origin);
  const entry=page.locator('.web-topbar').getByRole('button',{name:'标准算例',exact:true});
  await entry.click();let dialog=page.getByRole('dialog',{name:'标准算例',exact:true});
  await dialog.getByRole('heading',{name:'结构 · 钢悬臂梁',exact:true}).waitFor();
  await dialog.getByRole('heading',{name:'气动 · 低速空气管流',exact:true}).waitFor();
  await dialog.getByRole('heading',{name:'KiCad · 5V LED 小板',exact:true}).waitFor();
  if(mutations.length)throw new Error('Opening gallery mutated state');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  if(!await entry.evaluate(node=>node===document.activeElement))throw new Error('Close did not restore entry focus');
  await page.locator('.project-switcher').getByRole('button',{name:'已有项目',exact:false}).click();
  failCatalog=true;await entry.click();dialog=page.getByRole('dialog',{name:'标准算例',exact:true});
  await dialog.getByRole('alert').filter({hasText:'示例资源暂不可用'}).waitFor();
  await dialog.getByRole('button',{name:'重新加载算例'}).click();
  await dialog.getByRole('heading',{name:'结构 · 钢悬臂梁',exact:true}).waitFor();
  if(screenshot)await page.screenshot({path:screenshot,fullPage:true});
  const create=dialog.getByRole('button',{name:'创建个人示例项目',exact:true}).first();
  await create.click();await dialog.getByRole('alert').filter({hasText:'请稍后再创建'}).waitFor();
  await create.click();await dialog.waitFor({state:'detached'});
  await page.locator('.web-topbar').getByText('结构 · 钢悬臂梁',{exact:true}).waitFor();
  if(mutations.length!==2 || mutations.some(item=>item.path!=='/api/demos'||item.body.id!=='structure'))throw new Error('Unexpected solver/model or import requests');
  await page.setViewportSize({width:640,height:900});await entry.click();dialog=page.getByRole('dialog',{name:'标准算例',exact:true});
  await dialog.getByRole('heading',{name:'KiCad · 5V LED 小板',exact:true}).waitFor();
  const box=await dialog.boundingBox();if(!box||box.x<0||box.x+box.width>641)throw new Error('Gallery overflowed narrow viewport');
  const buttonBox=await entry.boundingBox();if(!buttonBox||buttonBox.x<0||buttonBox.x+buttonBox.width>641)throw new Error('Persistent entry is off screen');
  await dialog.getByRole('button',{name:'关闭标准算例',exact:true}).click();
  if(errors.length)throw new Error(errors.join('\n'));
  return {topRightEntry:true,homeAndProjectAccess:true,threeExamples:true,escapeFocus:true,catalogRetry:true,importRetryAndNavigation:true,narrowLayout:true,noSolverCalls:true};
}
