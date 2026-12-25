/**
 * 极简安全 Markdown 渲染器：先转义全部原文，再生成受控标签。
 * 支持：标题、段落、换行、加粗、斜体、删除线、行内代码、围栏代码块、引用、无序/有序列表、分隔线、http(s) 链接。
 */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);
}

export function renderMarkdown(source) {
  if (source === null || source === undefined) return '';
  const tokens = [];
  let text = String(source).replace(/\r\n?/g, '\n');

  // 1) 围栏代码块（包括流式输出中尚未闭合的代码块）
  text = text.replace(/```([^\n`]*)\n?([\s\S]*?)(?:```|$)/g, (_m, langRaw, codeRaw) => {
    const lang = String(langRaw || '').trim().split(/\s+/)[0].replace(/[^A-Za-z0-9_+#.-]/g, '').slice(0, 24);
    const code = String(codeRaw).replace(/\n$/, '');
    const html = `<div class="code-block"><div class="code-head"><span>${escapeHtml(lang || 'code')}</span><button type="button" class="code-copy">复制</button></div><pre><code>${escapeHtml(code)}</code></pre></div>`;
    tokens.push(html);
    return `\n\uE000B${tokens.length - 1}\uE001\n`;
  });

  // 2) 转义剩余原文，并抽出单行行内代码
  text = escapeHtml(text).replace(/`([^`\n]+)`/g, (_m, code) => {
    tokens.push(`<code>${code}</code>`);
    return `\uE000I${tokens.length - 1}\uE001`;
  });

  function inline(line) {
    let s = line;
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\uE000I(\d+)\uE001/g, (_m, i) => tokens[Number(i)] || '');
    return s;
  }

  const out = [];
  let para = [];
  let listType = null;
  let listItems = [];

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (listType && listItems.length) {
      out.push(`<${listType}>${listItems.map((item) => `<li>${inline(item)}</li>`).join('')}</${listType}>`);
    }
    listType = null;
    listItems = [];
  };
  const flushAll = () => { flushPara(); flushList(); };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    const block = /^\uE000B(\d+)\uE001$/.exec(trimmed);
    if (block) {
      flushAll();
      out.push(tokens[Number(block[1])] || '');
      continue;
    }
    if (!trimmed) { flushAll(); continue; }

    let m = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (m) {
      flushAll();
      const level = m[1].length;
      out.push(`<h${level}>${inline(m[2])}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushAll();
      out.push('<hr>');
      continue;
    }
    m = /^>\s?(.*)$/.exec(trimmed);
    if (m) {
      flushAll();
      out.push(`<blockquote>${inline(m[1])}</blockquote>`);
      continue;
    }
    m = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (m) {
      flushPara();
      if (listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(m[1]);
      continue;
    }
    m = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (m) {
      flushPara();
      if (listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(m[1]);
      continue;
    }
    flushList();
    para.push(trimmed);
  }
  flushAll();
  return out.join('\n');
}
