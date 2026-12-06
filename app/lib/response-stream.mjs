export async function readProviderStream(body, chat, onDelta) {
  let pending = '';
  let content = '';
  let refusal = '';
  let finishReason;
  let response;
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      const event = JSON.parse(data);
      if (event.error || event.type === 'error') throw new Error('ИИ не завершил ответ. Повторите запрос.');
      if (chat) {
        const choice = event.choices?.[0];
        const text = choice?.delta?.content;
        if (typeof text === 'string') {
          content += text;
          onDelta(text);
        }
        refusal += choice?.delta?.refusal || '';
        finishReason = choice?.finish_reason || finishReason;
      } else if (event.type === 'response.output_text.delta') {
        onDelta(event.delta);
      } else if (['response.completed','response.incomplete','response.failed'].includes(event.type)) {
        response = event.response;
      }
    }
  }
  if (chat && finishReason) return {choices:[{message:{content,refusal},finish_reason:finishReason}]};
  if (response) return response;
  throw new Error('Соединение прервалось до завершения ответа. Повторите запрос.');
}

// Review schemas consist of objects with string and boolean fields. Preview only
// decoded fields whose complete JSON token has arrived, leaving validation to the final result.
export function reviewStream(onPreview, format) {
  if (!onPreview) return {};
  const tokenPattern = /"(?:[^"\\]|\\.)*"|true|false|null|[{}:,]|\s+/y;
  const fields = Object.create(null);
  const stack = [];
  let key;
  let pending = '';
  let lastPreview = '';
  return {onDelta(delta) {
    pending += delta;
    let consumed = 0;
    let changed = false;
    tokenPattern.lastIndex = 0;
    for (let match; (match = tokenPattern.exec(pending));) {
      consumed = tokenPattern.lastIndex;
      const token = match[0];
      if (token === '{') {
        const next = stack.length ? Object.create(null) : fields;
        if (stack.length) stack.at(-1)[key] = next;
        stack.push(next);
        key = undefined;
      } else if (token === '}') {
        stack.pop();
        key = undefined;
      } else if (token.startsWith('"') || token === 'true' || token === 'false' || token === 'null') {
        if (key === undefined) key = JSON.parse(token);
        else {
          stack.at(-1)[key] = JSON.parse(token);
          key = undefined;
          changed = true;
        }
      }
    }
    pending = pending.slice(consumed);
    if (!changed) return;
    const preview = format(fields);
    if (!preview || preview === lastPreview) return;
    lastPreview = preview;
    onPreview(preview);
  }};
}
