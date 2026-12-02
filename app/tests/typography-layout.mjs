import assert from 'node:assert/strict';
export async function auditTypography(page,stage){
  const original=page.viewportSize(),issues=[];
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:1050});await page.waitForTimeout(220);
    const result=await page.evaluate(()=>{
      const failures=[],short=/^(а|в|и|к|о|с|у|без|во|для|до|за|из|на|над|не|но|об|от|по|под|при|со|или)$/iu;
      const targets=[...document.querySelectorAll('p,legend,label')].filter(n=>n.getClientRects().length&&!n.closest('.message-row.user,.employee-suggestion-text,.stats-table-wrap')&&getComputedStyle(n).position!=='absolute');
      for(const element of targets){
        const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT),lines=[];
        while(walker.nextNode())for(const match of walker.currentNode.textContent.matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)){
          const range=document.createRange();range.setStart(walker.currentNode,match.index);range.setEnd(walker.currentNode,match.index+match[0].length);const rect=range.getBoundingClientRect();if(!rect.width)continue;
          let line=lines.find(item=>Math.abs(item.top-rect.top)<4);if(!line){line={top:rect.top,words:[]};lines.push(line);}line.words.push(match[0]);
        }
        lines.sort((a,b)=>a.top-b.top);const count=lines.reduce((n,l)=>n+l.words.length,0);
        if(count<5||lines.length<2)continue;
        if(lines.at(-1).words.length===1)failures.push({kind:'orphan',text:element.textContent.replaceAll('\u00a0',' '),tail:lines.at(-1).words[0]});
        for(const line of lines.slice(0,-1))if(short.test(line.words.at(-1)))failures.push({kind:'short-word',text:element.textContent.replaceAll('\u00a0',' '),tail:line.words.at(-1)});
      }
      const overflow=document.documentElement.scrollWidth>innerWidth;
      return {overflow,failures,...(overflow?{elements:[...document.querySelectorAll('body *')].filter(n=>n.getClientRects().length&&!n.closest('.stats-table-wrap')&&(n.getBoundingClientRect().right>innerWidth+1||n.scrollWidth>n.clientWidth+1)).map(n=>({tag:n.tagName,id:n.id,cls:n.className,width:n.getBoundingClientRect().width,text:n.textContent.slice(0,90)}))}:{})};
    });
    if(result.overflow||result.failures.length)issues.push({stage,width,...result});
  }
  await page.setViewportSize(original);await page.waitForTimeout(220);
  assert.deepEqual(issues,[],'Typography layout failures: '+JSON.stringify(issues));
}
