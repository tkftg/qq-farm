// Per-worker, transient idle pause. Never persist it as the owner's manual pauseUntil.
let idleProtectionUntil = 0;

function setIdleProtectionUntil(until) {
  idleProtectionUntil = Math.max(0, Number(until) || 0);
}

function getIdleProtectionUntil(now = Date.now()) {
  if (idleProtectionUntil <= now) idleProtectionUntil = 0;
  return idleProtectionUntil;
}

function planIdleProtection({ enabled, now, farmAt, helpAt, pastureAt, petTravelAt, ownDueAt, stealDueAt,
  horizonMs, activeMs }) {
  if (enabled !== true || (horizonMs > 0 && horizonMs <= activeMs)) return 0;
  if ((ownDueAt > 0 && ownDueAt <= now) || (stealDueAt > 0 && stealDueAt <= now)) return 0;
  // Ordinary patrols must both have finished; summary refresh floors and independent
  // watchlist polling do not shorten this explicit idle pause. Known maturity does.
  let until = Math.min(Number(farmAt) || now, Number(helpAt) || now);
  // 牧场与宠物旅行也要参与：漏掉会把到点归来结算/重新出发一并顺延挂起。
  // 只在传了有效值时才参与，保持不传时的旧行为不变。
  const pastureUntil = Number(pastureAt) || 0;
  if (pastureUntil > now) until = Math.min(until, pastureUntil);
  const petTravelUntil = Number(petTravelAt) || 0;
  if (petTravelUntil > now) until = Math.min(until, petTravelUntil);
  if (ownDueAt > now) until = Math.min(until, ownDueAt - 10_000);
  if (stealDueAt > now) until = Math.min(until, stealDueAt - 1500);
  return until - now >= 60_000 ? until : 0;
}

module.exports = { setIdleProtectionUntil, getIdleProtectionUntil, planIdleProtection };
