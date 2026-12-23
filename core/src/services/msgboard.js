/**
 * 农场留言板服务（msgboardpb.MsgBoardService）
 *
 * 注意：官方服务名无 `gamepb.` 前缀，直接为 `msgboardpb.MsgBoardService`！
 * - 留言列表（自己或好友）、发留言（支持可见范围）、回复留言
 * - 点赞/取消点赞（留言 entry_type=1 / 回复 entry_type=3）、置顶/取消置顶、删除留言或回复
 * - 互动通知列表与清理
 * - 欢迎语签名设置与留言板开关控制
 */

const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, toLong } = require('../utils/utils');
const { createModuleLogger } = require('./logger');

const MSG_BOARD_SERVICE = 'msgboardpb.MsgBoardService';
const ENTRY_TYPE_MESSAGE = 1;
const ENTRY_TYPE_REPLY = 3;

const VISIBILITY_LABELS = {
    1: '所有人可见',
    2: '仅主人可见',
    3: '仅好友可见',
};

const INTERACTION_TYPE_LABELS = {
    1: '给你留了言',
    2: '赞了你的留言',
    3: '赞了你的欢迎语',
    4: '回复了你的留言',
    5: '置顶了你的留言',
};

const logger = createModuleLogger('msgboard');

function getSelfGid() {
    return toNum(getUserState()?.gid);
}

function normalizeReply(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
        id: String(raw.id || ''),
        gid: toNum(raw.gid),
        authorGid: toNum(raw.author_gid),
        authorName: String(raw.author_name || `GID:${toNum(raw.author_gid)}`),
        authorAvatar: String(raw.author_avatar || ''),
        authorLevel: toNum(raw.author_level),
        content: String(raw.content || ''),
        createTime: toNum(raw.create_time),
        likeCount: toNum(raw.like_count),
        isLiked: !!raw.is_liked,
        replyToGid: toNum(raw.reply_to_gid),
        replyToName: String(raw.reply_to_name || ''),
        parentId: String(raw.parent_id || ''),
        replyToReplyId: String(raw.reply_to_reply_id || ''),
    };
}

function normalizeMessage(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const visibility = toNum(raw.visibility) || 1;
    return {
        id: String(raw.id || ''),
        gid: toNum(raw.gid),
        authorGid: toNum(raw.author_gid),
        authorName: String(raw.author_name || `GID:${toNum(raw.author_gid)}`),
        authorAvatar: String(raw.author_avatar || ''),
        authorLevel: toNum(raw.author_level),
        content: String(raw.content || ''),
        createTime: toNum(raw.create_time),
        likeCount: toNum(raw.like_count),
        isLiked: !!raw.is_liked,
        visibility,
        visibilityLabel: VISIBILITY_LABELS[visibility] || '公开',
        pinnedTime: toNum(raw.pinned_time),
        isPinned: toNum(raw.pinned_time) > 0,
        replyCount: toNum(raw.reply_count),
        replies: (Array.isArray(raw.replies) ? raw.replies : []).map(normalizeReply).filter(Boolean),
    };
}

function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object') {
        return {
            welcomeMessage: '',
            welcomeUpdatedTime: 0,
            welcomeRecord: null,
            closed: false,
            messageUnreadCount: 0,
            notificationUnreadCount: 0,
        };
    }
    const wr = raw.welcome_record;
    return {
        welcomeMessage: String(raw.welcome_message || ''),
        welcomeUpdatedTime: toNum(raw.welcome_updated_time),
        welcomeRecord: wr ? {
            content: String(wr.content || ''),
            updatedTime: toNum(wr.updated_time),
            entryId: String(wr.entry_id || ''),
            likeCount: toNum(wr.like_count),
            isLiked: !!wr.is_liked,
        } : null,
        closed: !!raw.msgboard_closed,
        messageUnreadCount: toNum(raw.message_unread_count),
        notificationUnreadCount: toNum(raw.notification_unread_count),
    };
}

function normalizeInteraction(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = toNum(raw.type);
    return {
        interactionId: String(raw.interaction_id || ''),
        type,
        typeLabel: INTERACTION_TYPE_LABELS[type] || '互动通知',
        fromGid: toNum(raw.from_gid),
        fromName: String(raw.from_name || `GID:${toNum(raw.from_gid)}`),
        fromAvatar: String(raw.from_avatar || ''),
        fromLevel: toNum(raw.from_level),
        entryId: String(raw.entry_id || ''),
        contentPreview: String(raw.content_preview || ''),
        createTime: toNum(raw.create_time),
        isRead: !!raw.is_read,
        ownerGid: toNum(raw.owner_gid),
        replyToContent: String(raw.reply_to_content || ''),
        replyToGid: toNum(raw.reply_to_gid),
        replyToName: String(raw.reply_to_name || ''),
    };
}

async function getMessageList({ gid = 0, page = 1, pageSize = 20 } = {}) {
    const targetGid = toNum(gid) || getSelfGid();
    if (targetGid <= 0) throw new Error('尚未获取到账号 GID，无法读取留言板');

    const req = types.MsgBoardGetMessageListRequest.encode(
        types.MsgBoardGetMessageListRequest.create({
            gid: toLong(targetGid),
            page: Math.max(1, toNum(page) || 1),
            page_size: Math.min(50, Math.max(1, toNum(pageSize) || 20)),
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'GetMessageList', req);
    const reply = types.MsgBoardGetMessageListResponse.decode(body);

    return {
        ownerGid: targetGid,
        selfGid: getSelfGid(),
        isSelf: targetGid === getSelfGid(),
        messages: (Array.isArray(reply?.messages) ? reply.messages : []).map(normalizeMessage).filter(Boolean),
        hasMore: !!reply?.has_more,
        profile: normalizeProfile(reply?.profile),
        fetchedAt: Date.now(),
    };
}

async function postMessage({ ownerGid = 0, content, visibility = 1 } = {}) {
    const targetGid = toNum(ownerGid) || getSelfGid();
    const authorGid = getSelfGid();
    const text = String(content || '').trim();
    if (targetGid <= 0 || authorGid <= 0) throw new Error('无效的留言目标 GID');
    if (!text) throw new Error('留言内容不能为空');
    if (text.length > 200) throw new Error('留言内容不能超过 200 字');

    const vis = [1, 2, 3].includes(toNum(visibility)) ? toNum(visibility) : 1;
    const req = types.MsgBoardPostMessageRequest.encode(
        types.MsgBoardPostMessageRequest.create({
            owner_gid: toLong(targetGid),
            author_gid: toLong(authorGid),
            content: text,
            visibility: vis,
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'PostMessage', req);
    const reply = types.MsgBoardPostMessageResponse.decode(body);
    logger.info(`已在 GID:${targetGid} 留言板发布留言`);
    return {
        ok: true,
        message: normalizeMessage(reply?.message),
    };
}

async function postReply({ parentId, content, replyToId = '' } = {}) {
    const pid = String(parentId || '').trim();
    const text = String(content || '').trim();
    const authorGid = getSelfGid();
    if (!pid) throw new Error('缺少目标留言 ID');
    if (!text) throw new Error('回复内容不能为空');

    const req = types.MsgBoardPostReplyRequest.encode(
        types.MsgBoardPostReplyRequest.create({
            parent_id: pid,
            author_gid: toLong(authorGid),
            content: text,
            reply_to_id: String(replyToId || ''),
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'PostReply', req);
    const reply = types.MsgBoardPostReplyResponse.decode(body);
    return {
        ok: true,
        reply: normalizeReply(reply?.reply),
    };
}

async function deleteEntry(entryId) {
    const id = String(entryId || '').trim();
    if (!id) throw new Error('缺少待删除的条目 ID');

    const req = types.MsgBoardDeleteEntryRequest.encode(
        types.MsgBoardDeleteEntryRequest.create({ entry_id: id })
    ).finish();
    await sendMsgAsync(MSG_BOARD_SERVICE, 'DeleteEntry', req);
    return { ok: true, entryId: id };
}

async function likeEntry({ entryId, isLike = true, entryType = ENTRY_TYPE_MESSAGE } = {}) {
    const id = String(entryId || '').trim();
    if (!id) throw new Error('缺少点赞条目 ID');
    const type = toNum(entryType) === ENTRY_TYPE_REPLY ? ENTRY_TYPE_REPLY : ENTRY_TYPE_MESSAGE;

    const req = types.MsgBoardLikeEntryRequest.encode(
        types.MsgBoardLikeEntryRequest.create({
            entry_id: id,
            is_like: !!isLike,
            entry_type: type,
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'LikeEntry', req);
    const reply = types.MsgBoardLikeEntryResponse.decode(body);
    return {
        ok: true,
        entryId: id,
        likeCount: toNum(reply?.like_count),
        isLiked: !!reply?.is_liked,
    };
}

async function pinEntry({ entryId, pinned = true } = {}) {
    const id = String(entryId || '').trim();
    if (!id) throw new Error('缺少置顶条目 ID');

    const req = types.MsgBoardPinEntryRequest.encode(
        types.MsgBoardPinEntryRequest.create({
            entry_id: id,
            pinned: !!pinned,
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'PinEntry', req);
    const reply = types.MsgBoardPinEntryResponse.decode(body);
    return {
        ok: true,
        message: normalizeMessage(reply?.message),
    };
}

async function getInteractions({ page = 1, pageSize = 20 } = {}) {
    const req = types.MsgBoardGetInteractionsRequest.encode(
        types.MsgBoardGetInteractionsRequest.create({
            page: Math.max(1, toNum(page) || 1),
            page_size: Math.min(50, Math.max(1, toNum(pageSize) || 20)),
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'GetInteractions', req);
    const reply = types.MsgBoardGetInteractionsResponse.decode(body);
    return {
        interactions: (Array.isArray(reply?.interactions) ? reply.interactions : [])
            .map(normalizeInteraction)
            .filter(Boolean),
        hasMore: !!reply?.has_more,
        lastReadTime: toNum(reply?.last_notification_read_time),
    };
}

async function deleteInteractions(interactionIds = []) {
    const ids = (Array.isArray(interactionIds) ? interactionIds : []).map(x => String(x || '').trim()).filter(Boolean);
    if (ids.length === 0) return { ok: true, deletedCount: 0 };

    const req = types.MsgBoardDeleteInteractionsRequest.encode(
        types.MsgBoardDeleteInteractionsRequest.create({ interaction_ids: ids })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'DeleteInteractions', req);
    const reply = types.MsgBoardDeleteInteractionsResponse.decode(body);
    return {
        ok: true,
        deletedCount: toNum(reply?.deleted_count),
    };
}

async function setProfile({ welcomeMessage = '', authPrompted = false } = {}) {
    const ownerGid = getSelfGid();
    if (ownerGid <= 0) throw new Error('尚未获取到账号 GID');

    const req = types.MsgBoardSetMsgBoardProfileRequest.encode(
        types.MsgBoardSetMsgBoardProfileRequest.create({
            owner_gid: toLong(ownerGid),
            welcome_message: String(welcomeMessage || '').trim().slice(0, 120),
            auth_prompted: !!authPrompted,
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'SetMsgBoardProfile', req);
    const reply = types.MsgBoardSetMsgBoardProfileResponse.decode(body);
    return {
        ok: true,
        profile: normalizeProfile(reply?.profile),
    };
}

async function setClosed(closed) {
    const ownerGid = getSelfGid();
    if (ownerGid <= 0) throw new Error('尚未获取到账号 GID');

    const req = types.MsgBoardSetMsgBoardClosedRequest.encode(
        types.MsgBoardSetMsgBoardClosedRequest.create({
            owner_gid: toLong(ownerGid),
            closed: !!closed,
        })
    ).finish();
    const { body } = await sendMsgAsync(MSG_BOARD_SERVICE, 'SetMsgBoardClosed', req);
    const reply = types.MsgBoardSetMsgBoardClosedResponse.decode(body);
    return {
        ok: true,
        profile: normalizeProfile(reply?.profile),
    };
}

module.exports = {
    ENTRY_TYPE_MESSAGE,
    ENTRY_TYPE_REPLY,
    normalizeProfile,
    getMessageList,
    postMessage,
    postReply,
    deleteEntry,
    likeEntry,
    pinEntry,
    getInteractions,
    deleteInteractions,
    setProfile,
    setClosed,
};
