// Administrator usage UI contract; no real user data or provider calls.
export default async function verifySimulationUsage(page, origin) {
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  const rows=[{owner:'a',name:'测试甲',connection_name:'测试连接',model:'fixture',calls:3,failures:1,unknown:0,input:30,output:6,cacheRead:0,cacheWrite:0,total:36,structureCalls:2,fluidCalls:4,circuitCalls:5,unclassifiedToolCalls:1},{owner:'b',name:'历史缺失',connection_name:'测试连接',model:'fixture',calls:1,failures:0,unknown:1,input:0,output:0,cacheRead:0,cacheWrite:0,total:0,structureCalls:null,fluidCalls:null,circuitCalls:null,unclassifiedToolCalls:0}];
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());let data={};
    if(url.pathname==='/api/bootstrap')data={user:{id:'admin',name:'管理员测试',admin:true},csrf:'fixture',version:'test',executionReady:true};
    else if(url.pathname==='/api/projects')data={projects:[]};
    else if(url.pathname==='/api/demos')data={demos:[]};
    else if(url.pathname==='/api/leaderboards')data={usage:[],feedback:[]};
    else if(url.pathname==='/api/admin/models')data={connections:[]};
    else if(url.pathname==='/api/admin/status')data={ready:true,reason:'ready',active:{count:0},queued:{count:0}};
    else if(url.pathname==='/api/admin/usage')data={rows,requests:[],users:[{id:'a',name:'测试甲'}],toolUsageNote:'已识别调用，包含失败，不代表成功求解次数。'};
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(origin);await page.getByRole('button',{name:'管理后台',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'管理员控制台'});await dialog.getByRole('button',{name:'用户用量',exact:true}).click();
  for(const name of ['结构仿真调用（已识别）','流体仿真调用（已识别）','电路板调用（已识别）','未分类工具调用'])await dialog.getByRole('columnheader',{name,exact:true}).waitFor();
  const first=dialog.locator('tbody tr').filter({hasText:'测试甲'});await first.waitFor();
  const values=await first.locator('td').allTextContents();
  if(values.slice(-4).join(',')!=='2,4,5,1')throw new Error('Domain counters displayed incorrectly');
  const missing=await dialog.locator('tbody tr').filter({hasText:'历史缺失'}).locator('td').allTextContents();
  if(missing.slice(-4).join(',')!=='未知,未知,未知,0')throw new Error('Missing history turned into zero');
  const href=await dialog.getByRole('link',{name:'导出 CSV'}).getAttribute('href');if(!href?.startsWith('/api/admin/usage.csv?'))throw new Error('CSV scope lost');
  if(errors.length)throw new Error(errors.join('\n'));
  return {threeDomains:true,unknownPreserved:true,csvEndpoint:true};
}
