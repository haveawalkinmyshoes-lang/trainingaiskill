const nbsp='\u00a0';

// Presentation only: callers must never write this formatted text back to storage.
export function typographicText(text,{bindTail=true}={}){
  return text.split('\n').map(line=>{
    let value=line
      .replace(/(?<![\p{L}\p{N}_])(?:а|в|и|к|о|с|у|без|во|для|до|за|из|на|над|не|но|об|от|по|под|при|со|или)[ \t]+(?=\S)/giu,match=>match.trimEnd()+nbsp)
      .replace(/([^\s]+)[ \t]+(бы|же|ли)(?=[\s.,!?;:]|$)/giu,(_,word,particle)=>word+nbsp+particle)
      .replace(/Тво(?:й|его|ему|им|ём)[ \t]+Нейротренер(?:а|у|ом|е)?/giu,match=>match.replace(/[ \t]+/g,nbsp))
      .replace(/(\d+(?:[.,]\d+)?(?:-\d+)?)[ \t]+(зв[её]зд[\p{L}]*|символ[\p{L}]*|дней|дня|день|час[\p{L}]*|минут[\p{L}]*|руб[\p{L}]*|%)(?!\p{L})/giu,(_,number,unit)=>number+nbsp+unit)
      .replace(/(^|\s)([A-ZА-ЯЁ]|\d+)[ \t]+-[ \t]+/g,(_,prefix,token)=>prefix+token+nbsp+'-'+nbsp);
    // Keep a short final pair together, without creating an unbreakable sentence.
    if(bindTail)value=value.replace(/([^\s]+)[ \t]+([^\s]+)([ \t]*)$/u,(match,left,right,end)=>left.length+right.length<=22?left+nbsp+right+end:match);
    return value;
  }).join('\n');
}

export function startTypography(root){
  const excluded='script,style,input,textarea,select,code,pre,svg,[contenteditable="true"],.message-row.user,.employee-suggestion-text,[data-typography="off"]';
  const observer=new MutationObserver(flush);
  function flush(){
    observer.disconnect();
    try{
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      while(walker.nextNode()){
        const node=walker.currentNode;
        if(!node.parentElement||node.parentElement.closest(excluded))continue;
        const formatted=typographicText(node.nodeValue,{bindTail:!node.parentElement.closest('h1,h2,h3,h4,legend,button')});
        if(formatted!==node.nodeValue)node.nodeValue=formatted;
      }
    }finally{observer.observe(root,{childList:true,characterData:true,subtree:true});}
  }
  flush();
  return ()=>observer.disconnect();
}
