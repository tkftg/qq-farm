/**
 * Proto 加载与消息类型管理
 *
 * 生命周期规则（2026-09-18 启动竞态修复）：
 * - loadProto 并发调用共享同一次加载；完整加载并解析全部类型成功后才发布就绪。
 *   旧实现把加载开头创建的 root 当成就绪判据，协议加载窗口内（约 55ms）的
 *   面板读取会在本地编码前抛 TypeError——「协议已就绪」从来不等同于「加载完成」。
 * - 加载或类型解析失败时，本次调用与所有等待者统一以本地错误结束，并保持
 *   未就绪状态（root 不发布、types 不被半成品污染）；失败后不自动重试，
 *   只有再次显式调用 loadProto 才发起一次新尝试。
 * - waitForProtoReady 只等待「已经发起」的那次真实加载；尚未开始加载或上次
 *   加载已失败时立即抛出本地错误，不替调用者启动加载，也不留下悬挂等待。
 *   注意：协议就绪不等于登录/连接就绪，调用方仍需各自校验连接状态。
 */

const protobuf = require('protobufjs');
const { getResourcePath } = require('../config/runtime-paths');
const { log } = require('./utils');

// Proto 根对象与所有消息类型。types 是唯一导出的稳定引用，只做原地填充，
// 不整体替换（farm-api 等模块持有同一引用）。
let root = null;
const types = {};

// 当前（或最近一次）加载：成功后保留供复用；失败后 loadError 记录原因。
let loadPromise = null;
let loadError = null;

/** 真实执行一次加载：成功后才发布 root 并原地填充 types；任何失败整体抛出。 */
async function performLoad() {
    const resolved = Object.create(null);
    const newRoot = new protobuf.Root();
    await newRoot.load([
        getResourcePath('proto', 'game.proto'),
        getResourcePath('proto', 'userpb.proto'),
        getResourcePath('proto', 'plantpb.proto'),
        getResourcePath('proto', 'corepb.proto'),
        getResourcePath('proto', 'shoppb.proto'),
        getResourcePath('proto', 'friendpb.proto'),
        getResourcePath('proto', 'visitpb.proto'),
        getResourcePath('proto', 'notifypb.proto'),
        getResourcePath('proto', 'taskpb.proto'),
        getResourcePath('proto', 'itempb.proto'),
        getResourcePath('proto', 'paypb.proto'),
        getResourcePath('proto', 'emailpb.proto'),
        getResourcePath('proto', 'mallpb.proto'),
        getResourcePath('proto', 'redpacketpb.proto'),
        getResourcePath('proto', 'qqvippb.proto'),
        getResourcePath('proto', 'sharepb.proto'),
        getResourcePath('proto', 'illustratedpb.proto'),
        getResourcePath('proto', 'interactpb.proto'),
        getResourcePath('proto', 'dogpb.proto'),
        getResourcePath('proto', 'activitypb.proto'),
        getResourcePath('proto', 'maple-market.proto'),
        getResourcePath('proto', 'travel-battle-pass.proto'),
        getResourcePath('proto', 'plum-wine.proto'),
        getResourcePath('proto', 'snow-village.proto'),
        getResourcePath('proto', 'invite-gift.proto'),
        getResourcePath('proto', 'pet-diary.proto'),
        getResourcePath('proto', 'mysteryshoppb.proto'),
        getResourcePath('proto', 'acepb.proto'),
        getResourcePath('proto', 'careerpb.proto'),
        getResourcePath('proto', 'globalscenepb.proto'),
        getResourcePath('proto', 'animalpb.proto'),
        getResourcePath('proto', 'ranchpb.proto'),
        getResourcePath('proto', 'ranchlabpb.proto'),
        getResourcePath('proto', 'homesteadpb.proto'),
        getResourcePath('proto', 'travelpb.proto'),
        getResourcePath('proto', 'cardbookpb.proto'),
        getResourcePath('proto', 'collectionpb.proto'),
        getResourcePath('proto', 'closefriendpb.proto'),
        getResourcePath('proto', 'iaapb.proto'),
        getResourcePath('proto', 'achievepb.proto'),
        getResourcePath('proto', 'solartermspb.proto'),
        getResourcePath('proto', 'weatherpb.proto'),
        getResourcePath('proto', 'giftcode.proto'),
        getResourcePath('proto', 'orderpb.proto'),
        getResourcePath('proto', 'msgboardpb.proto'),
        getResourcePath('proto', 'ranchdecorpb.proto'),
        getResourcePath('proto', 'mutantpb.proto'),
        getResourcePath('proto', 'guidepb.proto'),
        getResourcePath('proto', 'avatarframepb.proto'),
        getResourcePath('proto', 'skinpb.proto'),
        getResourcePath('proto', 'qqgrouppb.proto'),
        getResourcePath('proto', 'miscpb.proto'),
        getResourcePath('proto', 'restaurantpb.proto'),
        getResourcePath('proto', 'restaurant-activity.proto'),
    ], { keepCase: true });

    // 网关
    resolved.GateMessage = newRoot.lookupType('gatepb.Message');
    resolved.GateMeta = newRoot.lookupType('gatepb.Meta');
    resolved.EventMessage = newRoot.lookupType('gatepb.EventMessage');

    // 用户
    resolved.LoginRequest = newRoot.lookupType('gamepb.userpb.LoginRequest');
    resolved.LoginReply = newRoot.lookupType('gamepb.userpb.LoginReply');
    resolved.HeartbeatRequest = newRoot.lookupType('gamepb.userpb.HeartbeatRequest');
    resolved.HeartbeatReply = newRoot.lookupType('gamepb.userpb.HeartbeatReply');
    resolved.BatchBasicInfoRequest = newRoot.lookupType('gamepb.userpb.BatchBasicInfoRequest');
    resolved.BatchBasicInfoReply = newRoot.lookupType('gamepb.userpb.BatchBasicInfoReply');
    resolved.ReportArkClickRequest = newRoot.lookupType('gamepb.userpb.ReportArkClickRequest');
    resolved.ReportArkClickReply = newRoot.lookupType('gamepb.userpb.ReportArkClickReply');
    resolved.AntiDataRequest = newRoot.lookupType('gamepb.acepb.AntiDataRequest');
    resolved.AntiDataReply = newRoot.lookupType('gamepb.acepb.AntiDataReply');
    resolved.CareerInfoGetRequest = newRoot.lookupType('gamepb.careerpb.CareerInfoGetRequest');
    resolved.CareerInfoGetReply = newRoot.lookupType('gamepb.careerpb.CareerInfoGetReply');

    // 农场
    resolved.AllLandsRequest = newRoot.lookupType('gamepb.plantpb.AllLandsRequest');
    resolved.AllLandsReply = newRoot.lookupType('gamepb.plantpb.AllLandsReply');
    resolved.HarvestRequest = newRoot.lookupType('gamepb.plantpb.HarvestRequest');
    resolved.RefreshLandsRequest = newRoot.lookupType('gamepb.plantpb.RefreshLandsRequest');
    resolved.RefreshLandsReply = newRoot.lookupType('gamepb.plantpb.RefreshLandsReply');
    resolved.HarvestReply = newRoot.lookupType('gamepb.plantpb.HarvestReply');
    resolved.WaterLandRequest = newRoot.lookupType('gamepb.plantpb.WaterLandRequest');
    resolved.WaterLandReply = newRoot.lookupType('gamepb.plantpb.WaterLandReply');
    resolved.FarmingRequest = newRoot.lookupType('gamepb.plantpb.FarmingRequest');
    resolved.FarmingReply = newRoot.lookupType('gamepb.plantpb.FarmingReply');
    resolved.WeedOutRequest = newRoot.lookupType('gamepb.plantpb.WeedOutRequest');
    resolved.WeedOutReply = newRoot.lookupType('gamepb.plantpb.WeedOutReply');
    resolved.InsecticideRequest = newRoot.lookupType('gamepb.plantpb.InsecticideRequest');
    resolved.InsecticideReply = newRoot.lookupType('gamepb.plantpb.InsecticideReply');
    resolved.RemovePlantRequest = newRoot.lookupType('gamepb.plantpb.RemovePlantRequest');
    resolved.RemovePlantReply = newRoot.lookupType('gamepb.plantpb.RemovePlantReply');
    resolved.PutInsectsRequest = newRoot.lookupType('gamepb.plantpb.PutInsectsRequest');
    resolved.PutInsectsReply = newRoot.lookupType('gamepb.plantpb.PutInsectsReply');
    resolved.PutWeedsRequest = newRoot.lookupType('gamepb.plantpb.PutWeedsRequest');
    resolved.PutWeedsReply = newRoot.lookupType('gamepb.plantpb.PutWeedsReply');
    resolved.PutSocialItemRequest = newRoot.lookupType('gamepb.plantpb.PutSocialItemRequest');
    resolved.PutSocialItemReply = newRoot.lookupType('gamepb.plantpb.PutSocialItemReply');
    resolved.CleanSocialItemsRequest = newRoot.lookupType('gamepb.plantpb.CleanSocialItemsRequest');
    resolved.CleanSocialItemsReply = newRoot.lookupType('gamepb.plantpb.CleanSocialItemsReply');
    resolved.UpgradeLandRequest = newRoot.lookupType('gamepb.plantpb.UpgradeLandRequest');
    resolved.UpgradeLandReply = newRoot.lookupType('gamepb.plantpb.UpgradeLandReply');
    resolved.UnlockLandRequest = newRoot.lookupType('gamepb.plantpb.UnlockLandRequest');
    resolved.UnlockLandReply = newRoot.lookupType('gamepb.plantpb.UnlockLandReply');
    resolved.CheckCanOperateRequest = newRoot.lookupType('gamepb.plantpb.CheckCanOperateRequest');
    resolved.CheckCanOperateReply = newRoot.lookupType('gamepb.plantpb.CheckCanOperateReply');
    resolved.CheckCanHelpRequest = newRoot.lookupType('gamepb.plantpb.CheckCanHelpRequest');
    resolved.CheckCanHelpReply = newRoot.lookupType('gamepb.plantpb.CheckCanHelpReply');
    resolved.FarmSocialEventInfo = newRoot.lookupType('gamepb.plantpb.FarmSocialEventInfo');
    resolved.CropSocialEventInfo = newRoot.lookupType('gamepb.plantpb.CropSocialEventInfo');
    resolved.LandOpDrop = newRoot.lookupType('gamepb.plantpb.LandOpDrop');
    resolved.FarmReward = newRoot.lookupType('gamepb.plantpb.FarmReward');
    resolved.FertilizeRequest = newRoot.lookupType('gamepb.plantpb.FertilizeRequest');
    resolved.FertilizeReply = newRoot.lookupType('gamepb.plantpb.FertilizeReply');

    // 背包/仓库
    resolved.BagRequest = newRoot.lookupType('gamepb.itempb.BagRequest');
    resolved.BagReply = newRoot.lookupType('gamepb.itempb.BagReply');
    resolved.GetBagRequest = newRoot.lookupType('gamepb.itempb.GetBagRequest');
    resolved.GetBagReply = newRoot.lookupType('gamepb.itempb.GetBagReply');
    resolved.GetBagTabRequest = newRoot.lookupType('gamepb.itempb.GetBagTabRequest');
    resolved.GetBagTabReply = newRoot.lookupType('gamepb.itempb.GetBagTabReply');
    resolved.BagTabInfo = newRoot.lookupType('gamepb.itempb.BagTabInfo');
    resolved.TakeoutDishReceipt = newRoot.lookupType('gamepb.itempb.TakeoutDishReceipt');
    resolved.UseTakeoutReply = newRoot.lookupType('gamepb.itempb.UseTakeoutReply');
    resolved.GetRechargeInfoRequest = newRoot.lookupType('gamepb.paypb.GetRechargeInfoRequest');
    resolved.GetRechargeInfoReply = newRoot.lookupType('gamepb.paypb.GetRechargeInfoReply');
    resolved.RechargeInfoNotify = newRoot.lookupType('gamepb.paypb.RechargeInfoNotify');
    resolved.SellRequest = newRoot.lookupType('gamepb.itempb.SellRequest');
    resolved.SellReply = newRoot.lookupType('gamepb.itempb.SellReply');
    resolved.CannelNewRequest = newRoot.lookupType('gamepb.itempb.CannelNewRequest');
    resolved.CannelNewReply = newRoot.lookupType('gamepb.itempb.CannelNewReply');
    resolved.UseRequest = newRoot.lookupType('gamepb.itempb.UseRequest');
    resolved.UseTarget = newRoot.lookupType('gamepb.itempb.UseTarget');
    resolved.UseReply = newRoot.lookupType('gamepb.itempb.UseReply');
    resolved.ItemUseDailyCount = newRoot.lookupType('gamepb.itempb.ItemUseDailyCount');
    resolved.ItemUseDailyNotify = newRoot.lookupType('gamepb.itempb.ItemUseDailyNotify');
    resolved.BatchUseRequest = newRoot.lookupType('gamepb.itempb.BatchUseRequest');
    resolved.BatchUseReply = newRoot.lookupType('gamepb.itempb.BatchUseReply');
    resolved.PlantRequest = newRoot.lookupType('gamepb.plantpb.PlantRequest');
    resolved.PlantReply = newRoot.lookupType('gamepb.plantpb.PlantReply');
    resolved.PlantItem = newRoot.lookupType('gamepb.plantpb.PlantItem');

    // 商店
    resolved.ShopProfilesRequest = newRoot.lookupType('gamepb.shoppb.ShopProfilesRequest');
    resolved.ShopProfilesReply = newRoot.lookupType('gamepb.shoppb.ShopProfilesReply');
    resolved.ShopInfoRequest = newRoot.lookupType('gamepb.shoppb.ShopInfoRequest');
    resolved.ShopInfoReply = newRoot.lookupType('gamepb.shoppb.ShopInfoReply');
    resolved.RotationShopInfoRequest = newRoot.lookupType('gamepb.shoppb.RotationShopInfoRequest');
    resolved.RotationShopInfoReply = newRoot.lookupType('gamepb.shoppb.RotationShopInfoReply');
    resolved.RotationShopCategory = newRoot.lookupType('gamepb.shoppb.RotationShopCategory');
    resolved.RotationGoods = newRoot.lookupType('gamepb.shoppb.RotationGoods');
    resolved.RotationBuyGoodsRequest = newRoot.lookupType('gamepb.shoppb.RotationBuyGoodsRequest');
    resolved.RotationBuyGoodsReply = newRoot.lookupType('gamepb.shoppb.RotationBuyGoodsReply');
    resolved.BuyGoodsRequest = newRoot.lookupType('gamepb.shoppb.BuyGoodsRequest');
    resolved.BuyGoodsReply = newRoot.lookupType('gamepb.shoppb.BuyGoodsReply');
    resolved.RefreshShopInfoRequest = newRoot.lookupType('gamepb.shoppb.RefreshShopInfoRequest');
    resolved.RefreshShopInfoReply = newRoot.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    resolved.RefreshShopBuyRequest = newRoot.lookupType('gamepb.shoppb.RefreshShopBuyRequest');
    resolved.RefreshShopBuyReply = newRoot.lookupType('gamepb.shoppb.RefreshShopBuyReply');
    resolved.RefreshShopRefreshRequest = newRoot.lookupType('gamepb.shoppb.RefreshShopRefreshRequest');
    resolved.RefreshShopRefreshReply = newRoot.lookupType('gamepb.shoppb.RefreshShopRefreshReply');
    resolved.GetMonthCardInfosRequest = newRoot.lookupType('gamepb.mallpb.GetMonthCardInfosRequest');
    resolved.GetMonthCardInfosReply = newRoot.lookupType('gamepb.mallpb.GetMonthCardInfosReply');
    resolved.ClaimMonthCardRewardRequest = newRoot.lookupType('gamepb.mallpb.ClaimMonthCardRewardRequest');
    resolved.ClaimMonthCardRewardReply = newRoot.lookupType('gamepb.mallpb.ClaimMonthCardRewardReply');
    resolved.GetTodayClaimStatusRequest = newRoot.lookupType('gamepb.redpacketpb.GetTodayClaimStatusRequest');
    resolved.GetTodayClaimStatusReply = newRoot.lookupType('gamepb.redpacketpb.GetTodayClaimStatusReply');
    resolved.ClaimRedPacketRequest = newRoot.lookupType('gamepb.redpacketpb.ClaimRedPacketRequest');
    resolved.ClaimRedPacketReply = newRoot.lookupType('gamepb.redpacketpb.ClaimRedPacketReply');
    resolved.GetMallListBySlotTypeRequest = newRoot.lookupType('gamepb.mallpb.GetMallListBySlotTypeRequest');
    resolved.GetMallListBySlotTypeResponse = newRoot.lookupType('gamepb.mallpb.GetMallListBySlotTypeResponse');
    resolved.MallGoods = newRoot.lookupType('gamepb.mallpb.MallGoods');
    resolved.PurchaseLimit = newRoot.lookupType('gamepb.mallpb.PurchaseLimit');
    resolved.PurchaseRequest = newRoot.lookupType('gamepb.mallpb.PurchaseRequest');
    resolved.PurchaseResponse = newRoot.lookupType('gamepb.mallpb.PurchaseResponse');
    resolved.GetActiveMysteryNPCRequest = newRoot.lookupType('gamepb.mysteryshoppb.GetActiveNPCRequest');
    resolved.GetActiveMysteryNPCReply = newRoot.lookupType('gamepb.mysteryshoppb.GetActiveNPCReply');
    resolved.BuyMysteryShopRequest = newRoot.lookupType('gamepb.mysteryshoppb.BuyRequest');
    resolved.BuyMysteryShopReply = newRoot.lookupType('gamepb.mysteryshoppb.BuyReply');
    resolved.AbandonMysteryShopRequest = newRoot.lookupType('gamepb.mysteryshoppb.AbandonRequest');
    resolved.AbandonMysteryShopReply = newRoot.lookupType('gamepb.mysteryshoppb.AbandonReply');
    resolved.RefreshVipInfoRequest = newRoot.lookupType('gamepb.qqvippb.RefreshVipInfoRequest');
    resolved.RefreshVipInfoReply = newRoot.lookupType('gamepb.qqvippb.RefreshVipInfoReply');
    resolved.GetQQVipRewardsStatusRequest = newRoot.lookupType('gamepb.qqvippb.GetQQVipRewardsStatusRequest');
    resolved.GetQQVipRewardsStatusReply = newRoot.lookupType('gamepb.qqvippb.GetQQVipRewardsStatusReply');
    resolved.ClaimQQVipRewardsRequest = newRoot.lookupType('gamepb.qqvippb.ClaimQQVipRewardsRequest');
    resolved.ClaimQQVipRewardsReply = newRoot.lookupType('gamepb.qqvippb.ClaimQQVipRewardsReply');
    resolved.VipInfoUpdatedNTF = newRoot.lookupType('gamepb.qqvippb.VipInfoUpdatedNTF');
    resolved.VipRewardsUpdatedNTF = newRoot.lookupType('gamepb.qqvippb.VipRewardsUpdatedNTF');
    resolved.CheckCanShareRequest = newRoot.lookupType('gamepb.sharepb.CheckCanShareRequest');
    resolved.CheckCanShareReply = newRoot.lookupType('gamepb.sharepb.CheckCanShareReply');
    resolved.ReportShareRequest = newRoot.lookupType('gamepb.sharepb.ReportShareRequest');
    resolved.ReportShareReply = newRoot.lookupType('gamepb.sharepb.ReportShareReply');
    resolved.ClaimShareRewardRequest = newRoot.lookupType('gamepb.sharepb.ClaimShareRewardRequest');
    resolved.ClaimShareRewardReply = newRoot.lookupType('gamepb.sharepb.ClaimShareRewardReply');
    resolved.GetIllustratedListV2Request = newRoot.lookupType('gamepb.illustratedpb.GetIllustratedListV2Request');
    resolved.GetIllustratedListV2Reply = newRoot.lookupType('gamepb.illustratedpb.GetIllustratedListV2Reply');
    resolved.ClaimAllRewardsV2Request = newRoot.lookupType('gamepb.illustratedpb.ClaimAllRewardsV2Request');
    resolved.ClaimAllRewardsV2Reply = newRoot.lookupType('gamepb.illustratedpb.ClaimAllRewardsV2Reply');
    resolved.GetRanchWeightScoreV2Request = newRoot.lookupType('gamepb.illustratedpb.GetRanchWeightScoreV2Request');
    resolved.GetRanchWeightScoreV2Reply = newRoot.lookupType('gamepb.illustratedpb.GetRanchWeightScoreV2Reply');
    resolved.GetIllustratedLevelListV2Request = newRoot.lookupType('gamepb.illustratedpb.GetIllustratedLevelListV2Request');
    resolved.GetIllustratedLevelListV2Reply = newRoot.lookupType('gamepb.illustratedpb.GetIllustratedLevelListV2Reply');
    resolved.IllustratedLevelEntry = newRoot.lookupType('gamepb.illustratedpb.IllustratedLevelEntry');
    resolved.IllustratedLevelReward = newRoot.lookupType('corepb.Item');
    resolved.CoreItem = newRoot.lookupType('corepb.Item');

    // 活动
    resolved.ActivityGetGroupRequest = newRoot.lookupType('gamepb.activitypb.GetGroupRequest');
    resolved.ActivityGetGroupReply = newRoot.lookupType('gamepb.activitypb.GetGroupReply');
    resolved.ActivityOperateRequest = newRoot.lookupType('gamepb.activitypb.OperateRequest');
    resolved.ActivityOperateReply = newRoot.lookupType('gamepb.activitypb.OperateReply');
    // 萌宠成长日记（S3）操作协议，来自官方小程序 1.14.0.1 编码器（参考仓库只读对照移植）
    for (const name of ['PetDiaryOperateRequest', 'PetDiaryOperateReply', 'PetDiaryGetGroupReply']) {
        resolved[name] = newRoot.lookupType(`gamepb.activitypb.${name}`);
    }
    resolved.ActivityRandomShopInfo = newRoot.lookupType('gamepb.activitypb.RandomShopInfo');
    resolved.ActivityExchangeShopInfo = newRoot.lookupType('gamepb.activitypb.ExchangeShopInfo');
    resolved.ActivityExchangeShopOperateParams = newRoot.lookupType('gamepb.activitypb.ExchangeShopOperateParams');
    resolved.ActivityDrawInfo = newRoot.lookupType('gamepb.activitypb.DrawInfo');
    resolved.ActivityDrawResult = newRoot.lookupType('gamepb.activitypb.DrawResult');
    resolved.ActivityQingmeiClaimParams = newRoot.lookupType('gamepb.activitypb.QingmeiClaimParams');
    resolved.ActivityQingmeiWineStartParams = newRoot.lookupType('gamepb.activitypb.QingmeiWineStartParams');
    resolved.ActivityQingmeiWineBrewParams = newRoot.lookupType('gamepb.activitypb.QingmeiWineBrewParams');
    resolved.ActivityQingmeiWineSellParams = newRoot.lookupType('gamepb.activitypb.QingmeiWineSellParams');
    resolved.ActivityQingmeiPreviewResult = newRoot.lookupType('gamepb.activitypb.QingmeiPreviewResult');
    resolved.ActivityQingmeiBrewResult = newRoot.lookupType('gamepb.activitypb.QingmeiBrewResult');
    resolved.ActivityQingmeiSellResult = newRoot.lookupType('gamepb.activitypb.QingmeiSellResult');
    resolved.ActivityQingmeiClaimResult = newRoot.lookupType('gamepb.activitypb.QingmeiClaimResult');
    resolved.ActivityActivityInfo = newRoot.lookupType('gamepb.activitypb.ActivityInfo');
    resolved.ActivityListRequest = newRoot.lookupType('gamepb.activitypb.ListRequest');
    resolved.ActivityListReply = newRoot.lookupType('gamepb.activitypb.ListReply');
    resolved.ActivityStarRecordInfo = newRoot.lookupType('gamepb.activitypb.StarRecordInfo');
    resolved.ActivityStarRecordClaimResult = newRoot.lookupType('gamepb.activitypb.StarRecordClaimResult');
    resolved.MapleMarketGetGroupReply = newRoot.lookupType('gamepb.maplemarketpb.MapleMarketGetGroupReply');
    resolved.MapleMarketOperateRequest = newRoot.lookupType('gamepb.maplemarketpb.MapleMarketOperateRequest');
    resolved.MapleMarketOperateReply = newRoot.lookupType('gamepb.maplemarketpb.MapleMarketOperateReply');
    resolved.TravelBattlePassGetGroupReply = newRoot.lookupType('gamepb.travelbattlepasspb.TravelBattlePassGetGroupReply');
    resolved.TravelBattlePassOperateRequest = newRoot.lookupType('gamepb.travelbattlepasspb.TravelBattlePassOperateRequest');
    resolved.TravelBattlePassOperateReply = newRoot.lookupType('gamepb.travelbattlepasspb.TravelBattlePassOperateReply');
    resolved.PlumWineGetGroupReply = newRoot.lookupType('gamepb.plumwinepb.PlumWineGetGroupReply');
    resolved.PlumWineOperateRequest = newRoot.lookupType('gamepb.plumwinepb.PlumWineOperateRequest');
    resolved.PlumWineOperateReply = newRoot.lookupType('gamepb.plumwinepb.PlumWineOperateReply');
    resolved.PlumWineReportShareRequest = newRoot.lookupType('gamepb.plumwinepb.PlumWineReportShareRequest');
    resolved.SnowVillageArkClickParam = newRoot.lookupType('gamepb.snowvillagepb.ShareRewardArkClickParam');
    resolved.SnowVillageListReply = newRoot.lookupType('gamepb.snowvillagepb.SnowVillageListReply');
    resolved.SnowVillageGetGroupReply = newRoot.lookupType('gamepb.snowvillagepb.SnowVillageGetGroupReply');
    resolved.SnowVillageOperateRequest = newRoot.lookupType('gamepb.snowvillagepb.SnowVillageOperateRequest');
    resolved.SnowVillageOperateReply = newRoot.lookupType('gamepb.snowvillagepb.SnowVillageOperateReply');
    resolved.InviteGiftGetGroupReply = newRoot.lookupType('gamepb.invitegiftpb.InviteGiftGetGroupReply');
    resolved.InviteGiftOperateRequest = newRoot.lookupType('gamepb.invitegiftpb.InviteGiftOperateRequest');
    resolved.InviteGiftOperateReply = newRoot.lookupType('gamepb.invitegiftpb.InviteGiftOperateReply');
    resolved.RestaurantActivityListRequest = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityListRequest');
    resolved.RestaurantActivityListReply = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityListReply');
    resolved.RestaurantActivityGetGroupRequest = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityGetGroupRequest');
    resolved.RestaurantActivityGetGroupReply = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityGetGroupReply');
    resolved.RestaurantActivityOperateRequest = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityOperateRequest');
    resolved.RestaurantActivityOperateReply = newRoot.lookupType('gamepb.restaurantactivitypb.RestaurantActivityOperateReply');
    // 奶茶热销中（S4，2026110100 族）已于 2026-11-16 退役归档（core/archive/milk-tea/）：
    // milktea.proto 与 MilkTeaGetGroupReply/MilkTeaOperateRequest/MilkTeaOperateReply
    // 三个解析类型一并移出，旧链路不可达。

    // 好友
    resolved.GetAllFriendsRequest = newRoot.lookupType('gamepb.friendpb.GetAllRequest');
    resolved.GetAllFriendsReply = newRoot.lookupType('gamepb.friendpb.GetAllReply');
    resolved.GetApplicationsRequest = newRoot.lookupType('gamepb.friendpb.GetApplicationsRequest');
    resolved.GetApplicationsReply = newRoot.lookupType('gamepb.friendpb.GetApplicationsReply');
    resolved.AcceptFriendsRequest = newRoot.lookupType('gamepb.friendpb.AcceptFriendsRequest');
    resolved.AcceptFriendsReply = newRoot.lookupType('gamepb.friendpb.AcceptFriendsReply');
    resolved.SyncAllFriendsRequest = newRoot.lookupType('gamepb.friendpb.SyncAllRequest');
    resolved.SyncAllFriendsReply = newRoot.lookupType('gamepb.friendpb.SyncAllReply');
    resolved.GetGameFriendsRequest = newRoot.lookupType('gamepb.friendpb.GetGameFriendsRequest');
    resolved.FriendGetBriefInfoRequest = newRoot.lookupType('gamepb.friendpb.GetBriefInfoRequest');
    resolved.FriendGetBriefInfoReply = newRoot.lookupType('gamepb.friendpb.GetBriefInfoReply');
    resolved.DelFriendRequest = newRoot.lookupType('gamepb.friendpb.DelFriendRequest');
    resolved.DelFriendReply = newRoot.lookupType('gamepb.friendpb.DelFriendReply');

    // 访问
    resolved.VisitEnterRequest = newRoot.lookupType('gamepb.visitpb.EnterRequest');
    resolved.VisitEnterReply = newRoot.lookupType('gamepb.visitpb.EnterReply');
    resolved.EnterHomesteadRequest = newRoot.lookupType('gamepb.visitpb.EnterHomesteadRequest');
    resolved.EnterHomesteadReply = newRoot.lookupType('gamepb.visitpb.EnterHomesteadReply');
    resolved.VisitLeaveRequest = newRoot.lookupType('gamepb.visitpb.LeaveRequest');
    resolved.VisitLeaveReply = newRoot.lookupType('gamepb.visitpb.LeaveReply');
    resolved.VisitEnterSceneRequest = newRoot.lookupType('gamepb.visitpb.EnterSceneRequest');
    resolved.VisitEnterSceneReply = newRoot.lookupType('gamepb.visitpb.EnterSceneReply');
    resolved.VisitLeaveSceneRequest = newRoot.lookupType('gamepb.visitpb.LeaveSceneRequest');
    resolved.VisitLeaveSceneReply = newRoot.lookupType('gamepb.visitpb.LeaveSceneReply');
    resolved.BriefDogInfo = newRoot.lookupType('gamepb.visitpb.BriefDogInfo');
    resolved.GetDogInfoRequest = newRoot.lookupType('gamepb.dogpb.GetDogInfoRequest');
    resolved.GetDogInfoReply = newRoot.lookupType('gamepb.dogpb.GetDogInfoReply');
    resolved.ClaimSkillGiftsRequest = newRoot.lookupType('gamepb.dogpb.ClaimSkillGiftsRequest');
    resolved.ClaimSkillGiftsReply = newRoot.lookupType('gamepb.dogpb.ClaimSkillGiftsReply');
    resolved.PendingGiftCountNotify = newRoot.lookupType('gamepb.dogpb.PendingGiftCountNotify');
    resolved.DeployDogRequest = newRoot.lookupType('gamepb.dogpb.DeployDogRequest');
    resolved.DeployDogReply = newRoot.lookupType('gamepb.dogpb.DeployDogReply');
    resolved.WithdrawDogRequest = newRoot.lookupType('gamepb.dogpb.WithdrawDogRequest');
    resolved.WithdrawDogReply = newRoot.lookupType('gamepb.dogpb.WithdrawDogReply');
    resolved.DogAddFoodRequest = newRoot.lookupType('gamepb.dogpb.AddFoodRequest');
    resolved.DogAddFoodReply = newRoot.lookupType('gamepb.dogpb.AddFoodReply');
    resolved.GetFriendFeedInfoRequest = newRoot.lookupType('gamepb.dogpb.GetFriendFeedInfoRequest');
    resolved.GetFriendFeedInfoReply = newRoot.lookupType('gamepb.dogpb.GetFriendFeedInfoReply');
    resolved.FeedFriendDogRequest = newRoot.lookupType('gamepb.dogpb.FeedFriendDogRequest');
    resolved.FeedFriendDogReply = newRoot.lookupType('gamepb.dogpb.FeedFriendDogReply');
    resolved.ActivateDogRequest = newRoot.lookupType('gamepb.dogpb.ActivateDogRequest');
    resolved.ActivateDogReply = newRoot.lookupType('gamepb.dogpb.ActivateDogReply');
    resolved.BuyAndActivateDogRequest = newRoot.lookupType('gamepb.dogpb.BuyAndActivateDogRequest');
    resolved.BuyAndActivateDogReply = newRoot.lookupType('gamepb.dogpb.BuyAndActivateDogReply');
    resolved.SetDogCustomNameRequest = newRoot.lookupType('gamepb.dogpb.SetDogCustomNameRequest');
    resolved.SetDogCustomNameReply = newRoot.lookupType('gamepb.dogpb.SetDogCustomNameReply');
    resolved.GetProtectLogsRequest = newRoot.lookupType('gamepb.dogpb.GetProtectLogsRequest');
    resolved.GetProtectLogsReply = newRoot.lookupType('gamepb.dogpb.GetProtectLogsReply');


    // 任务
    resolved.TaskInfoRequest = newRoot.lookupType('gamepb.taskpb.TaskInfoRequest');
    resolved.TaskInfoReply = newRoot.lookupType('gamepb.taskpb.TaskInfoReply');
    resolved.ClaimTaskRewardRequest = newRoot.lookupType('gamepb.taskpb.ClaimTaskRewardRequest');
    resolved.ClaimTaskRewardReply = newRoot.lookupType('gamepb.taskpb.ClaimTaskRewardReply');
    resolved.BatchClaimTaskRewardRequest = newRoot.lookupType('gamepb.taskpb.BatchClaimTaskRewardRequest');
    resolved.BatchClaimTaskRewardReply = newRoot.lookupType('gamepb.taskpb.BatchClaimTaskRewardReply');
    resolved.ClaimDailyRewardRequest = newRoot.lookupType('gamepb.taskpb.ClaimDailyRewardRequest');
    resolved.ClaimDailyRewardReply = newRoot.lookupType('gamepb.taskpb.ClaimDailyRewardReply');
    resolved.ClientReportProgressRequest = newRoot.lookupType('gamepb.taskpb.ClientReportProgressRequest');
    resolved.ClientReportProgressReply = newRoot.lookupType('gamepb.taskpb.ClientReportProgressReply');

    // 邮箱
    resolved.GetEmailListRequest = newRoot.lookupType('gamepb.emailpb.GetEmailListRequest');
    resolved.GetEmailListReply = newRoot.lookupType('gamepb.emailpb.GetEmailListReply');
    resolved.ClaimEmailRequest = newRoot.lookupType('gamepb.emailpb.ClaimEmailRequest');
    resolved.ClaimEmailReply = newRoot.lookupType('gamepb.emailpb.ClaimEmailReply');
    resolved.BatchClaimEmailRequest = newRoot.lookupType('gamepb.emailpb.BatchClaimEmailRequest');
    resolved.BatchClaimEmailReply = newRoot.lookupType('gamepb.emailpb.BatchClaimEmailReply');

    // 服务器推送通知
    resolved.LandsNotify = newRoot.lookupType('gamepb.plantpb.LandsNotify');
    resolved.BasicNotify = newRoot.lookupType('gamepb.userpb.BasicNotify');
    resolved.KickoutNotify = newRoot.lookupType('gatepb.KickoutNotify');
    resolved.FriendApplicationReceivedNotify = newRoot.lookupType('gamepb.friendpb.FriendApplicationReceivedNotify');
    resolved.FriendAddedNotify = newRoot.lookupType('gamepb.friendpb.FriendAddedNotify');
    resolved.InteractRecordsRequest = newRoot.lookupType('gamepb.interactpb.InteractRecordsRequest');
    resolved.InteractNewRecordNotify = newRoot.lookupType('gamepb.interactpb.InteractNewRecordNotify');
        resolved.InteractRecordsReply = newRoot.lookupType('gamepb.interactpb.InteractRecordsReply');
    resolved.ItemNotify = newRoot.lookupType('gamepb.itempb.ItemNotify');
    resolved.GoodsUnlockNotify = newRoot.lookupType('gamepb.shoppb.GoodsUnlockNotify');
    resolved.RefreshShopNotify = newRoot.lookupType('gamepb.shoppb.RefreshShopNotify');
    resolved.RefreshShopRefreshedNotify = newRoot.lookupType('gamepb.shoppb.RefreshShopRefreshedNotify');
    resolved.TaskInfoNotify = newRoot.lookupType('gamepb.taskpb.TaskInfoNotify');

    // ─── 游戏场景（牧场是独立场景，进出都要走这个服务）───
    resolved.PlayerSceneLoginRequest = newRoot.lookupType('gamepb.globalscenepb.PlayerSceneLoginRequest');
    resolved.PlayerSceneLoginReply = newRoot.lookupType('gamepb.globalscenepb.PlayerSceneLoginReply');
    resolved.GetPlayerSceneInfoRequest = newRoot.lookupType('gamepb.globalscenepb.GetPlayerSceneInfoRequest');
    resolved.GetPlayerSceneInfoReply = newRoot.lookupType('gamepb.globalscenepb.GetPlayerSceneInfoReply');
    resolved.SystemUnlockNotify = newRoot.lookupType('gamepb.userpb.SystemUnlockNotify');
    resolved.GlobalSceneUnlockNotify = newRoot.lookupType('gamepb.globalscenepb.GlobalSceneUnlockNotify');

    // ─── 牧场（gamepb.animalpb / homesteadpb / ranchpb）───
    //
    // 三个 namespace 用统一的 `Ranch<Name>` 前缀注册，避免与农场侧同名消息
    // 互相覆盖（ranchpb 里有全套“场景 2”背包/商店/图鉴/分享副本，名字与
    // itempb/shoppb/… 完全一样但字段不同，例如 ranchpb.Item 带 show/item_detail）。
    //
    // 单测里的假 Root 只有 lookupType（没有 lookup），跳过批量注册即可：
    // 那里不校验牧场类型，静默跳过不影响断言。
    if (typeof newRoot.lookup === 'function') {
        for (const ns of ['animalpb', 'homesteadpb', 'ranchpb', 'ranchlabpb']) {
            const pkg = newRoot.lookup(`gamepb.${ns}`);
            for (const def of pkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Ranch${def.name}`] = def;
            }
        }
        // 宠物旅行（gamepb.travelpb）使用 `Travel<Name>` 前缀，避免与 shoppb.BuyGoodsRequest 重名冲突
        const travelPkg = newRoot.lookup('gamepb.travelpb');
        if (travelPkg) {
            for (const def of travelPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Travel${def.name}`] = def;
            }
        }
        // 旅行纪念卡册（gamepb.cardbookpb）使用 `CardBook<Name>` 前缀
        const cardBookPkg = newRoot.lookup('gamepb.cardbookpb');
        if (cardBookPkg) {
            for (const def of cardBookPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`CardBook${def.name}`] = def;
            }
        }
        // 藏品系统（gamepb.collectionpb）使用 `Collection<Name>` 前缀
        const collectionPkg = newRoot.lookup('gamepb.collectionpb');
        if (collectionPkg) {
            for (const def of collectionPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Collection${def.name}`] = def;
            }
        }
        // 密友系统（gamepb.closefriendpb）使用 `CloseFriend<Name>` 前缀，避免 InteractRecord 与 interactpb 重名冲突
        const closeFriendPkg = newRoot.lookup('gamepb.closefriendpb');
        if (closeFriendPkg) {
            for (const def of closeFriendPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`CloseFriend${def.name}`] = def;
            }
        }
        // 广告服务（gamepb.iaapb）使用 `Iaa<Name>` 前缀，提供请求/状态识别支持
        const iaaPkg = newRoot.lookup('gamepb.iaapb');
        if (iaaPkg) {
            for (const def of iaaPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Iaa${def.name}`] = def;
            }
        }
        // 成就系统（gamepb.achievepb）使用 `Achieve<Name>` 前缀
        const achievePkg = newRoot.lookup('gamepb.achievepb');
        if (achievePkg) {
            for (const def of achievePkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Achieve${def.name}`] = def;
            }
        }
        // 节气 V2（gamepb.solartermspb）使用 `SolarTerms<Name>` 前缀
        const solarPkg = newRoot.lookup('gamepb.solartermspb');
        if (solarPkg) {
            for (const def of solarPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`SolarTerms${def.name}`] = def;
            }
        }
        // 天气与天气采集瓶（gamepb.weatherpb）使用 `Weather<Name>` 前缀
        const weatherPkg = newRoot.lookup('gamepb.weatherpb');
        if (weatherPkg) {
            for (const def of weatherPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Weather${def.name}`] = def;
            }
        }
        // 兑换码（gamepb.giftcode）使用 `GiftCode<Name>` 前缀
        const giftCodePkg = newRoot.lookup('gamepb.giftcode');
        if (giftCodePkg) {
            for (const def of giftCodePkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`GiftCode${def.name}`] = def;
            }
        }
        // 订单系统（gamepb.orderpb）使用 `Order<Name>` 前缀
        const orderPkg = newRoot.lookup('gamepb.orderpb');
        if (orderPkg) {
            for (const def of orderPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Order${def.name}`] = def;
            }
        }
        // 留言板（msgboardpb，官方无 gamepb. 前缀）使用 `MsgBoard<Name>` 前缀
        const msgBoardPkg = newRoot.lookup('msgboardpb');
        if (msgBoardPkg) {
            for (const def of msgBoardPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`MsgBoard${def.name}`] = def;
            }
        }
        // 牧场装饰（gamepb.ranchdecorpb）使用 `RanchDecor<Name>` 前缀
        const ranchDecorPkg = newRoot.lookup('gamepb.ranchdecorpb');
        if (ranchDecorPkg) {
            for (const def of ranchDecorPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`RanchDecor${def.name}`] = def;
            }
        }
        // 变异图鉴（gamepb.mutantpb）使用 `Mutant<Name>` 前缀
        const mutantPkg = newRoot.lookup('gamepb.mutantpb');
        if (mutantPkg) {
            for (const def of mutantPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Mutant${def.name}`] = def;
            }
        }
        // 弱引导（gamepb.guidepb）使用 `Guide<Name>` 前缀
        const guidePkg = newRoot.lookup('gamepb.guidepb');
        if (guidePkg) {
            for (const def of guidePkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Guide${def.name}`] = def;
            }
        }
        // 餐厅系统（gamepb.restaurantpb）使用 `Restaurant<Name>` 前缀
        const restaurantPkg = newRoot.lookup('gamepb.restaurantpb');
        if (restaurantPkg) {
            for (const def of restaurantPkg.nestedArray) {
                if (!def.name || !(def instanceof protobuf.Type)) continue;
                resolved[`Restaurant${def.name}`] = def;
            }
        }
    }

    // 完整加载与类型解析成功，才发布就绪：root 发布、types 原地填充（引用稳定）
    for (const key of Object.keys(resolved)) {
        types[key] = resolved[key];
    }
    root = newRoot;
    log('系统', 'Protobuf 定义加载完成');
}

/**
 * 加载协议定义。并发调用共享同一次加载；成功后再次调用直接复用结果；
 * 上次失败后再次调用会发起一次新尝试（不自动重试）。
 */
function loadProto() {
    if (loadPromise && !loadError) {
        return loadPromise;
    }
    loadError = null;
    log('系统', '正在加载 Protobuf 定义...');
    const attempt = performLoad();
    loadPromise = attempt;
    // 失败记账先于任何外部 awaiter 的回调执行：清除半成品就绪状态（root 不发布），
    // 保留错误供 waitForProtoReady 明确拒绝。成功路径无需额外处理。
    attempt.then(null, (err) => {
        if (loadPromise === attempt) {
            loadError = err;
        }
    });
    return attempt;
}

function getRoot() {
    return root;
}

async function waitForProtoReady() {
    if (loadError) {
        throw new Error(`Protobuf 定义加载失败: ${loadError.message}`);
    }
    if (loadPromise) {
        // 等待已发起的那次真实加载（成功即返回；失败会把底层错误抛给等待者）
        await loadPromise;
        return true;
    }
    throw new Error('Protobuf 定义尚未加载，请先调用 loadProto');
}

module.exports = { loadProto, types, getRoot, waitForProtoReady };
