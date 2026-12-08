export default async function verifyFeedbackUpdates(page, origin) {
  let fail = false;
  const errors = []; page.on('pageerror', error=>errors.push(error.message));
  const fixture = {id:'update-one',kind:'feature',title:'附件体验',description:'已上线；<img src=x onerror=alert(1)>仅作为文本',reporters:['测试甲'],status:'resolved',deployment:'deployed',occurred:Date.parse('2026-11-14T10:17:49+08:00'),created:Date.now(),updated:Date.now()};
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());let data={};
    if(url.pathname==='/api/bootstrap')data={user:{id:'fixture',name:'Fixture',admin:false},csrf:'test',version:'test',executionReady:true};
    else if(url.pathname==='/api/projects')data={projects:[]};
    else if(url.pathname==='/api/leaderboards')data={usage:[],feedback:[]};
    else if(url.pathname==='/api/demos')data={demos:[]};
    else if(url.pathname==='/api/feedback')data={items:[],hasMore:false};
    else if(url.pathname==='/api/feedback/updates'){
      if(fail){fail=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'fixture retry needed'})});return;}
      const offset=Number(url.searchParams.get('offset'));
      data={items:offset?[{...fixture,id:'last',title:'源码整理',reporters:[],status:'partial',deployment:'source_only',occurred:null}]:[fixture,{...fixture,id:'second',title:'STEP显示',reporters:['测试乙','测试丙']}],hasMore:offset===0,limit:20,offset};
    }
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(origin);await page.getByRole('button',{name:'问题 / 需求反馈',exact:true}).click();
  await page.getByRole('button',{name:'更新与解决记录',exact:true}).click();
  const section=page.getByRole('region',{name:'更新与解决记录'});
  await section.getByText('提出者：测试甲',{exact:true}).waitFor();
  await section.getByText('提出者：测试乙、测试丙',{exact:true}).waitFor();
  if(await section.locator('img').count())throw new Error('Description executed markup');
  await section.getByRole('button',{name:'下一页更新'}).click();
  await section.getByText('提出者：—（待补充）',{exact:true}).waitFor();
  await section.getByText('部分解决',{exact:true}).waitFor();
  await section.getByText('仅源码，未上线',{exact:false}).waitFor();
  fail=true;await section.getByRole('button',{name:'刷新更新记录'}).click();
  await section.getByRole('alert').filter({hasText:'fixture retry needed'}).waitFor();
  await section.getByRole('button',{name:'刷新更新记录'}).click();
  await section.getByText('提出者：—（待补充）',{exact:true}).waitFor();
  await page.getByRole('button',{name:'提交 / 我的反馈'}).click();await page.getByLabel('标题',{exact:true}).waitFor();
  if(errors.length)throw new Error(errors.join('\n'));
  return {reporterNames:true,unknownReporterBlank:true,separateStates:true,pagination:true,retry:true,escapedDescription:true,privateFormPreserved:true};
}
