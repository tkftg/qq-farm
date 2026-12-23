const { bindService, integer, id, keyText, list, flag, rewards } = require('./panel-rpc');
const { invalidatePanelBagCache } = require('./warehouse');

const friends = bindService('gamepb.friendpb.FriendService');
const close = bindService('gamepb.closefriendpb.CloseFriendService');
const board = bindService('msgboardpb.MsgBoardService');
const groups = bindService('gamepb.qqgrouppb.QQGroupService');
const misc = bindService('gamepb.miscpb.MiscService');
const packet = bindService('gamepb.redpacketpb.RedPacketService');
const share = bindService('gamepb.sharepb.ShareService');

function person(row) {
  return { gid: row.gid, name: row.remark || row.name, level: row.level, follow: !!row.tags?.is_follow, applied: row.applied };
}

async function friendList() {
  const { game_friends: rows } = await friends('GetAll', { global_scene_id: 1 });
  return rows.map(person);
}

async function recommendations(p) {
  const offset = integer(p.offset || 0, 0);
  // 原生微信可在授权后提供关系链回包，普通网页只能读取游戏已建立的分页会话。
  let reply;
  if (!offset && p.encryptedData && p.iv) {
    if (typeof p.encryptedData !== 'string' || p.encryptedData.length > 131072) throw new Error('微信授权数据无效');
    reply = await friends('GetWXRecommendations', { encrypted_data: p.encryptedData, iv: keyText(p.iv) });
  } else {
    reply = await friends('GetWXRecommendationsPage', { offset, page_size: 20 });
  }
  return { players: reply.players.map(person), more: reply.has_more, total: reply.total };
}

async function communityChoices(p) {
  if (p.recommended) {
    const data = await groups('GetRecommendGroups', { session_info: p.cursor ? keyText(p.cursor) : '' });
    return { groups: data.groups.map(g => ({ id: g.openid, name: g.group_name, count: g.binded_count })),
      next: data.is_end ? '' : data.session_info };
  }
  // QQ 群游标仅在本次请求内部使用，不返回浏览器或写入日志。
  const rows = [];
  let cookies = '';
  for (let i = 0; i < 10; i++) {
    const data = await groups('GetMyAuthGroups', { cookies });
    rows.push(...data.groups.map(g => ({ id: g.group_openid, name: g.group_name, count: g.binded_count })));
    if (!data.cookies || data.cookies === cookies || !data.groups.length) break;
    cookies = data.cookies;
  }
  return { groups: rows };
}

async function benefits(p) {
  if (p.type === 'follow') {
    const data = await misc('GetFollowGiftStatus');
    if (!data.is_followed || data.is_claimed) throw new Error('当前没有可领取的关注礼包');
    const result = await misc('ClaimFollowGift');
    return rewards(result.rewards);
  }
  if (p.type === 'invite') {
    const key = id(p.id);
    const { invite_info: info } = await share('GetInviteInfo');
    if (!info?.awards.some(x => x.id === key && x.can_award && !x.awarded)) throw new Error('邀请条件尚未满足或奖励已领取');
    const result = await share('GetInviteAward', { id: key });
    return rewards([...result.awards, ...result.compensated_items]);
  }
  if (p.type === 'packet') {
    const key = id(p.id);
    const { activities } = await packet('GetTodayClaimStatus', { activity_ids: [] });
    if (!activities.some(x => x.activity_id === key && !x.claimed_today && x.status === 1)) throw new Error('当前没有可领取的红包');
    const result = await packet('ClaimRedPacket', { activity_id: key });
    if (!result.item) throw new Error(`未收到红包奖励，状态 ${result.status}，请刷新核对`);
    return rewards([result.item]);
  }
  throw new Error('未知奖励类型');
}

module.exports = {
  friendList,
  async friendSettings() {
    const data = await friends('GetApplications');
    return { requests: data.applications.map(person), blocked: data.block_applications };
  },
  async blocked() {
    return (await friends('GetBlockList')).blocked_players.map(person);
  },
  async friendTag(p) {
    const { friend } = await friends('SetTags', { friend_gid: id(p.gid), tags: { is_new: false, is_follow: flag(p.follow) } });
    return friend ? person(friend) : {};
  },
  blockRequests: p => friends('SetBlockApplications', { block: flag(p.block) }),
  async blockFriend(p) {
    await friends(flag(p.block) ? 'BlockFriend' : 'UnblockFriend', { gid: id(p.gid) });
    return {};
  },
  rejectRequests: p => friends('RejectFriends', { friend_gids: list(p.ids) }),
  recommendations,
  async applyRecommendations(p) {
    const targets = list(p.ids);
    const { results } = await friends('ApplyWXFriends', { target_gids: targets });
    if (!targets.every(gid => results.some(r => r.target_gid === gid && r.success))) throw new Error('好友申请未全部成功，请刷新核对');
    return results;
  },
  candidatesSeen: () => close('MarkCloseFriendCandidatesViewed'),
  interactionsSeen: () => close('MarkCloseFriendInteractionsViewed', { global_scene_id: 1 }),
  async boardProfile(p) {
    const { profile } = await board('GetMsgBoardProfile', { owner_gid: id(p.gid) });
    if (!profile) throw new Error('留言板资料不存在');
    return require('./msgboard').normalizeProfile(profile);
  },
  messageDetails: p => board('GetMessageDetail', { entry_id: keyText(p.id) }),
  welcomeLike: p => board('LikeWelcomeHistory', { entry_id: keyText(p.id), is_like: flag(p.like) }),
  async community() {
    const data = await groups('GetBindInfo');
    return { ...data, bind_rewards: rewards(data.bind_rewards) };
  },
  communityChoices,
  async members(p) {
    const data = await groups('GetCommunityInfo', { page: integer(p.page || 1) });
    return { members: data.members.map(person), more: data.has_more, total: data.member_count };
  },
  bindGroup: p => groups('BindCommunity', { community_id: keyText(p.id) }),
  leaveGroup: () => groups('LeaveCommunity'),
  async groupGift() {
    const data = await groups('ClaimCommunityReward');
    invalidatePanelBagCache();
    return rewards(data.rewards);
  },
  followGift: () => misc('GetFollowGiftStatus'),
  followSeen: () => misc('MarkFollowGiftViewed'),
  packets: () => packet('GetTodayClaimStatus', { activity_ids: [] }),
  async invites() {
    const { invite_info: info } = await share('GetInviteInfo');
    return { count: info?.invitee_num || 0, awards: (info?.awards || []).map(a => ({ ...a, rewards: rewards(a.rewards) })) };
  },
  async claimBenefit(p) {
    const result = await benefits(p);
    invalidatePanelBagCache();
    return result;
  },
};
