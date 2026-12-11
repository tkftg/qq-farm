/**
 * 抓包服务 IP 工具
 *
 * 负责检测本机网卡地址并分类：
 * - tailscale：Tailscale 组网（CGNAT 100.64.0.0/10）
 * - lan：局域网（10/8、172.16/12、192.168/16）
 * - other：其他 IPv4（桥接、虚拟网卡等）
 */

const os = require('node:os');

/** Tailscale 使用 RFC 6598 CGNAT 段 100.64.0.0/10 */
const TAILSCALE_RANGE = { start: 0x64400000, end: 0x647FFFFF }; // 100.64.0.0 - 100.127.255.255

const IPV4_PART_RE = /^\d{1,3}$/;

const LAN_RANGES = [
  { start: 0x0A000000, end: 0x0AFFFFFF },   // 10.0.0.0/8
  { start: 0xAC100000, end: 0xAC1FFFFF },   // 172.16.0.0/12
  { start: 0xC0A80000, end: 0xC0A8FFFF },   // 192.168.0.0/16
];

const FAKE_IP_RANGE = { start: 0xC6120000, end: 0xC613FFFF }; // 198.18.0.0/15 (TUN FakeIP)
const VIRTUAL_IFACE_RE = /(?:^|[\s_-])(?:vethernet|wsl|hyper-v|docker|veth|br-|vmware|vmnet|virtualbox|vboxnet|loopback|meta|clash|mihomo|sing-box|tun\d*|tap\d*|utun\d*|wg\d*)(?:$|[\s_():-])/i;

/** 将点分 IPv4 字符串转为 32 位整数，失败返回 null */
function ipv4ToInt(ip) {
  if (typeof ip !== 'string') return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!IPV4_PART_RE.test(part)) return null;
    const num = Number.parseInt(part, 10);
    if (num < 0 || num > 255) return null;
    result = (result << 8) | num;
  }
  return result >>> 0;
}

/**
 * 将 IPv4 分类为 'tailscale' | 'lan' | 'other' | 'unknown'
 * @param {string} ip
 */
function classifyIpv4(ip) {
  const int = ipv4ToInt(ip);
  if (int === null) return 'unknown';
  if (int >= TAILSCALE_RANGE.start && int <= TAILSCALE_RANGE.end) return 'tailscale';
  if (LAN_RANGES.some(range => int >= range.start && int <= range.end)) return 'lan';
  return 'other';
}

/** 获取全部非回环 IPv4 地址（含网卡名） */
function getAllIpv4() {
  const interfaces = os.networkInterfaces();
  const result = [];
  for (const [name, addrs] of Object.entries(interfaces || {})) {
    for (const addr of addrs || []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      result.push({ name, address: addr.address, mac: addr.mac || '' });
    }
  }
  return result;
}

/** 获取去重后的全部非回环 IPv4 地址列表 */
function getIpv4Addresses() {
  return [...new Set(getAllIpv4().map(item => item.address))];
}

/** 判断一个 IP 是否属于 Tailscale 段
 * @returns {boolean} 是否为 Tailscale 地址 */
function isTailscaleIp(ip) {
  return classifyIpv4(ip) === 'tailscale';
}

/** 判断网卡名称是否属于常见虚拟/容器/代理 TUN 网卡（排除 Tailscale） */
function isVirtualInterfaceName(name) {
  const text = String(name || '').trim();
  if (!text || /tailscale/i.test(text)) return false;
  return VIRTUAL_IFACE_RE.test(text);
}

/** 判断 IP 是否属于代理 TUN FakeIP 保留网段 198.18.0.0/15 */
function isFakeIpRange(ip) {
  const int = ipv4ToInt(ip);
  if (int === null) return false;
  return int >= FAKE_IP_RANGE.start && int <= FAKE_IP_RANGE.end;
}

/** 局域网子网优先度：常见物理局域网 192.168/16 与 10/8 优先（0），172.16-31/12（常见容器/虚拟网段）次之（1） */
function lanSubnetRank(ip) {
  const int = ipv4ToInt(ip);
  if (int === null) return 9;
  if (int >= 0xC0A80000 && int <= 0xC0A8FFFF) return 0;
  if (int >= 0x0A000000 && int <= 0x0AFFFFFF) return 0;
  if (int >= 0xAC100000 && int <= 0xAC1FFFFF) return 1;
  return 2;
}

/**
 * 按配置解析需要对外公布的 IP 列表。
 *
 * @param {object} config - 抓包服务配置
 * @param {string|string[]} [config.advertiseIps] - 显式 IP 列表；包含 'auto' 时自动追加检测结果
 * @param {Array<{name?: string, address: string}>} [detectedEntries] - 可选的网卡检测列表（默认读取 os.networkInterfaces）
 * @returns {{ addresses: Array<{address: string, kind: string}>, host: string }} 公布的地址列表与首选地址
 */
function resolveAdvertiseAddresses(config = {}, detectedEntries = null) {
  const configured = Array.isArray(config.advertiseIps)
    ? config.advertiseIps
    : String(config.advertiseIps ?? 'auto').split(',').map(s => s.trim()).filter(Boolean);

  const rawDetected = Array.isArray(detectedEntries) ? detectedEntries : getAllIpv4();
  const useAuto = configured.length === 0 || configured.includes('auto');

  const candidateMap = new Map();
  for (const item of configured) {
    if (item === 'auto') continue;
    const ip = item.trim();
    if (ipv4ToInt(ip) !== null && !candidateMap.has(ip)) {
      candidateMap.set(ip, { address: ip, explicit: true, names: [] });
    }
  }
  if (useAuto) {
    for (const entry of rawDetected) {
      const ip = String(entry && entry.address || '').trim();
      if (ipv4ToInt(ip) === null) continue;
      const existing = candidateMap.get(ip);
      if (existing) {
        if (entry && entry.name) existing.names.push(entry.name);
      } else {
        candidateMap.set(ip, {
          address: ip,
          explicit: false,
          names: entry && entry.name ? [entry.name] : [],
        });
      }
    }
  }

  const preferOrder = Array.isArray(config.preferOrder)
    ? config.preferOrder.map(s => String(s).trim()).filter(Boolean)
    : ['tailscale', 'lan', 'other'];

  const ranked = Array.from(candidateMap.values(), (item) => {
    const kind = classifyIpv4(item.address);
    const hasVirtualName = item.names.length > 0 && item.names.every(isVirtualInterfaceName);
    const virtual = !item.explicit
      && kind !== 'tailscale'
      && (hasVirtualName || isFakeIpRange(item.address));
    return {
      address: item.address,
      kind,
      virtual,
    };
  });

  const rank = (kind) => {
    const index = preferOrder.indexOf(kind);
    return index === -1 ? preferOrder.length : index;
  };
  ranked.sort((a, b) =>
    Number(a.virtual) - Number(b.virtual)
    || rank(a.kind) - rank(b.kind)
    || (a.kind === 'lan' && b.kind === 'lan' ? lanSubnetRank(a.address) - lanSubnetRank(b.address) : 0)
    || a.address.localeCompare(b.address));

  const addresses = ranked.map(({ address, kind }) => ({ address, kind }));
  const host = addresses.length > 0 ? addresses[0].address : '';
  return { addresses, host };
}

module.exports = {
  classifyIpv4,
  getAllIpv4,
  getIpv4Addresses,
  ipv4ToInt,
  isFakeIpRange,
  isTailscaleIp,
  isVirtualInterfaceName,
  resolveAdvertiseAddresses,
};
