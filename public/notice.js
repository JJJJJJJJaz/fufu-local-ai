/**
 * 首次使用声明：版权、非商业限制、核心修改审批、付费退款与侵权提醒。
 * 该声明是项目许可的一部分，分发/修改时不得删除、隐藏或绕过。
 */
export const PROJECT_NOTICE = Object.freeze({
  version: '1',
  storageKey: 'fufu.firstRunNotice.v1',
  author: 'JJJJJJJJaz',
  repoUrl: 'https://github.com/JJJJJJJJaz/fufu-local-ai',
  licenseName: 'Fufu Public Source Non-Commercial License 1.0'
});

export function firstRunNoticeHtml() {
  return `<div class="first-run-card" role="dialog" aria-modal="true" aria-labelledby="firstRunTitle" aria-describedby="firstRunDesc">
    <div class="first-run-badge"><span class="first-run-dot"></span>OFFICIAL FREE EDITION · 非商业公开源代码</div>
    <h2 id="firstRunTitle">这是 ${PROJECT_NOTICE.author} 的公开源代码项目</h2>
    <p id="firstRunDesc" class="first-run-lead">「芙芙」由作者免费公开源代码，<strong>不是付费商品</strong>。如果你从任何商家、个人或平台付费购买、付费安装或付费获取了本项目，该收费行为未经作者授权。</p>
    <div class="first-run-refund">
      <div class="first-run-refund-head"><span class="first-run-icon">!</span><strong>如果你是付费使用的，请立即申请退款</strong></div>
      <p>请保留<strong>付款记录、聊天截图、商品页面和交付内容截图</strong>，凭这些证据联系收款商家，明确要求全额退款。</p>
      <p>如果商家拒绝退款：请通过下方的 GitHub 仓库联系我，并附上付款与商家拒绝退款的截图。我会以<strong>侵权名义举报并追究该商家的责任</strong>，包括向支付渠道、平台和必要时的法律途径主张权利。</p>
      <p class="first-run-small">请不要先确认收货或删除订单记录；也不要相信“付费后才能使用/解锁正版”的说法。</p>
    </div>
    <div class="first-run-license">
      <strong>使用前请务必了解</strong>
      <ul>
        <li>本项目版权归 GitHub 账号 <b>${PROJECT_NOTICE.author}</b> 所有。</li>
        <li><b>禁止任何人</b>将本项目用于商业开发、销售、付费分发、付费服务或其他盈利行为。</li>
        <li>未经 <b>${PROJECT_NOTICE.author}</b> 事先明确批准，<b>不得修改源代码等核心内容</b>，不得制作或发布衍生版本。</li>
        <li>不得删除、隐藏或绕过本声明、版权声明与许可条款。</li>
      </ul>
      <p>本项目的源代码公开但附带非商业限制，不等同于可自由商用或随意改写的宽松开源许可；完整条款以仓库 <code>LICENSE</code> 为准。</p>
    </div>
    <a class="first-run-repo" href="${PROJECT_NOTICE.repoUrl}" target="_blank" rel="noopener noreferrer">
      <span>唯一官方 GitHub 仓库</span><strong>${PROJECT_NOTICE.repoUrl.replace('https://', '')}</strong>
    </a>
    <button type="button" class="first-run-accept">我已阅读并了解，继续使用</button>
    <p class="first-run-foot">Copyright © 2026 ${PROJECT_NOTICE.author} · All rights reserved.</p>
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
