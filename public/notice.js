/**
 * 首次使用声明：开源许可、商业双许可、版权与官方仓库。
 * 本声明是 Appropriate Legal Notices 的一部分；分发修改版时不得删除、隐藏或绕过。
 */
export const PROJECT_NOTICE = Object.freeze({
  version: '2',
  storageKey: 'fufu.firstRunNotice.v2',
  author: 'JJJJJJJJaz',
  repoUrl: 'https://github.com/JJJJJJJJaz/fufu-local-ai',
  licenseName: 'GNU AGPL v3.0-or-later',
  commercialUrl: 'https://github.com/JJJJJJJJaz/fufu-local-ai/blob/main/COMMERCIAL-LICENSE.md'
});

export function firstRunNoticeHtml() {
  return `<div class="first-run-card" role="dialog" aria-modal="true" aria-labelledby="firstRunTitle" aria-describedby="firstRunDesc">
    <div class="first-run-badge"><span class="first-run-dot"></span>OFFICIAL EDITION · 开源软件 · AGPL-3.0-or-later</div>
    <h2 id="firstRunTitle">芙芙是 ${PROJECT_NOTICE.author} 的开源项目</h2>
    <p id="firstRunDesc" class="first-run-lead">「芙芙」是免费公开源代码的本地 AI 项目，按 <strong>GNU AGPL v3.0 或更高版本</strong>发布；同时提供独立的商业许可。你可以使用、研究、修改和分享，商业使用也受 AGPL 允许，但必须遵守其条款。</p>
    <div class="first-run-refund">
      <div class="first-run-refund-head"><span class="first-run-icon">i</span><strong>使用前请了解你的权利与义务</strong></div>
      <p><strong>个人自用</strong>无需付费，也不需要向任何人申请许可。</p>
      <p>如果你取得或分发修改版，需要按 AGPL 提供对应源代码并保留本声明；若你通过网络向用户提供修改后的版本，还要按 AGPL 第 13 条向这些用户提供对应源代码的获取方式。</p>
      <p class="first-run-small">第三方商家提供的收费安装、托管或售后服务不代表作者官方授权。闭源集成、专有商业发行等无法履行 AGPL 的用途，须另行取得作者书面商业许可。</p>
    </div>
    <div class="first-run-license">
      <strong>许可摘要（完整条款以 LICENSE 为准）</strong>
      <ul>
        <li>版权所有 © 2026 <b>${PROJECT_NOTICE.author}</b>。</li>
        <li>开源许可：<b>AGPL-3.0-or-later</b>，包含专利授权与网络使用源代码义务。</li>
        <li>商业双许可：不愿或无法遵守 AGPL 的商业用途，需另行取得作者授权；AGPL 本身不禁止商业使用。</li>
        <li>请勿删除或绕过版权与许可声明；不得冒充作者官方版本或作出未经授权的背书。</li>
      </ul>
      <p>本项目不提供任何担保，除非适用法律要求或另行书面约定。插画、名称、商标及第三方组件的权利不因代码许可自动授予。</p>
    </div>
    <a class="first-run-repo" href="${PROJECT_NOTICE.repoUrl}" target="_blank" rel="noopener noreferrer">
      <span>唯一官方 GitHub 仓库</span><strong>${PROJECT_NOTICE.repoUrl.replace('https://', '')}</strong>
    </a>
    <button type="button" class="first-run-accept">我已阅读并了解，继续使用</button>
    <p class="first-run-foot">Copyright © 2026 ${PROJECT_NOTICE.author} · GNU AGPL v3.0-or-later · see LICENSE</p>
  </div>`;
}

export function mountFirstRunNotice({ storageKey = PROJECT_NOTICE.storageKey } = {}) {
  try { if (window.localStorage.getItem(storageKey) === PROJECT_NOTICE.version) return null; } catch { /* 无法写入时仍显示声明 */ }
  const overlay = document.createElement('div');
  overlay.id = 'firstRunNotice';
  overlay.className = 'first-run-overlay';
  overlay.innerHTML = firstRunNoticeHtml();
  document.body.appendChild(overlay);
  const button = overlay.querySelector('.first-run-accept');
  const dismiss = () => {
    try { window.localStorage.setItem(storageKey, PROJECT_NOTICE.version); } catch { /* ignore */ }
    overlay.remove();
  };
  button.addEventListener('click', dismiss);
  setTimeout(() => { try { button.focus({ preventScroll: true }); } catch { /* ignore */ } }, 40);
  return overlay;
}
