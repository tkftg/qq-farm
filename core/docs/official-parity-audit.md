# QQ 农场功能与官方客户端对照

本次以本地代码 `ca83627` 为起点，对照本机可用的微信小游戏客户端缓存 v92，涉及 13 个前端视图和 39 个本地协议文件。QQ 与微信共用的游戏服务可以对照，登录入口、渠道权限、灰度活动和新版本特有字段还需要各自的证据。没有连接真实账号、领取物品或消费货币。

## 功能现状

| 模块 | 已有实现 | 部分支持或未找到的部分 | 主要代码入口 |
| --- | --- | --- | --- |
| 账号和状态 | QQ、微信登录，账号切换，状态、心跳、余额同步、离线提醒 | 官方用户设置、默认场景设置没有找到对应调用 | `utils/network.js`、`services/diamond-balance.js`、`services/wx-login/` |
| 农场 | 土地、种植、施肥、浇水、除草、除虫、收获、铲除、解锁和升级 | 部分社交事件通过务农处理，未发现独立清理接口的调用 | `farm-api.js`、`farm-land-analyzer.js`、`farming-orchestrator.js` |
| 牧场 | 场景切换、动物详情、投放、生产、饲喂、收获、清理、抚摸、捐赠、饲料、部分建筑和牧场图鉴 | 设施自由摆放、移动、拆除、区域解锁和主城购买尚无完整调用链 | `pasture-api.js`、`pasture-actions.js`、`pasture-orchestrator.js` |
| 好友及密友 | 好友同步和访问、申请列表、帮忙、密友申请和解除、亲密度、互动道具、记录 | 本地名单和官方拉黑是两套机制。未找到官方拉黑、标签、微信好友推荐和部分已读标记调用 | `friend-api.js`、`friend-visit.js`、`close-friend.js` |
| 宠物旅行 | 旅行状态、初始礼包、行囊、出发、信件、结算、地图、日记、结伴、明信片及收发、纪念品 | 藏品许愿、好友藏品详情与点赞未见入口。结伴扩展字段保留兼容 | `pet-travel-*.js`、`pet-diary-operate.js` |
| 看家犬 | 信息、上阵、撤回、技能礼包 | 不含完整买狗、激活、喂食、改名、皮肤装备和守护日志 | `dog-skill-gifts.js` |
| 商城与背包 | 物品查询、使用、批量使用、出售，普通、轮换、稀有商店、商城、神秘商人、月卡和会员奖励 | 未发现物品锁定和解锁、直接充值支付调用。稀有商店自动购买仍使用原有背包限制 | `warehouse.js`、`mall.js`、`rare-shop.js`、`mystery-shop.js` |
| 图鉴及任务 | 作物及变异图鉴、补种购买、等级领奖、牧场体重积分、农场与牧场任务、活跃奖励 | 未找到图鉴清新标记、体重排名等完整调用。后台日常图鉴领取仍限现有普通图鉴范围 | `illustrated.js`、`task.js`、`pasture-api.js` |
| 邮箱、每日福利 | 邮件附件、每日分享、月卡、会员礼包、公告、基础节气奖励 | 未发现邮件批量删除、节气 V2 答题、兑换码等入口 | `email.js`、`share.js`、`monthcard.js`、`qqvip.js`、`activity.js` |
| 赛季和活动 | 赛季奖励、许愿、邀友、青梅酿、琼酿、以薯换福、川蜀纪行等独立适配 | 通用活动接口可以承载多种玩法。是否开放由服务端决定，v92 不足以验证后续所有活动 | `activity.js`、`*-activity.js`、`season-*.js` |
| 其他官方能力 | 项目另有自己的管理后台、卡密、统计、提醒和调度 | 官方订单、天气、成就领奖、皮肤与头像框装备、社区绑定、官方留言板未发现完整业务链 | 管理功能见 `controllers/` 和 `web/src/views/` |

上表未带目录的 JavaScript 文件均位于 `core/src/services/`。已有实现表示找到对应的本地功能代码，线上可用性还受账号等级、功能开关、活动时间和渠道影响。

## 本次修复与复核依据

| 功能 | 对照发现 | 已做调整 |
| --- | --- | --- |
| 旅行归来 | v92 的 `SettleView` 在字段 1、2 返回单城市和隐藏城市。旧判断只看列表、状态或奖励 | 兼容字段 1、2 和列表 6、7，去重并过滤零值。只有城市信息也能识别待结算 |
| 技能礼包 | `ClaimSkillGiftsReply` 可返回多条奖励和补偿。物品数与礼包份数不同 | 保留全部奖励，按服务端已领份数和剩余份数展示。看家犬信息中的时长按食物时长解码 |
| 土地与社交道具 | 解锁条件字段错位，施肥回包把嵌套物品当整数，务农掉落丢失。作物社交事件存在两种返回格式 | 修正解锁及升级字段，补齐施肥、收获、掉落与增益。统一黄金虫、足球等互斥判断，保留原开关 |
| 图鉴 | 刷新参数误传到稀有度，条目新标记被当成可领，字段 4 下一级预览被合入奖励列表，同时用背包 500 的差额判断成功 | 按类型请求，读取进度、层级和列表级领奖状态。只用实际奖励和已领等级确认成功，去掉两次背包查询 |
| 任务与货币 | 点券 1002 被当成经验，活动奖励和部分补偿未展示 | 区分金币 1001、点券 1002、钻石 1004、种植经验 1101，统一任务、邮箱、分享、月卡和会员奖励摘要 |
| 邮箱 | 批领只传首封，随后逐封重发，忽略失败 ID 和场景 | 同场景按邮箱去重批领，过滤已读和无附件项，扣除未领取 ID。部分失败或超时不把当天标记为完成 |
| 每日分享与邀请 | 分享回包实际是按分享 ID 索引的状态表。邀请上报的字符串和整数位置相反 | 每日分享读取 ID 1 的次数和领取状态。旧青梅酿使用 ID 11，后续琼酿保留项目已有 ID 32。邀请上报修正字段 3、4，未改登录请求 |
| 月卡 | 奖励列表、剩余天数与激活状态混用 | 按激活状态和两种可领标记筛选，部分领取失败可再次检查 |
| 神秘商人 | 官方返回多张商品卡，标价为单价，确认总价使用单价乘数量 | 保留全部商品与购买奖励，原价和实付均按数量计算。商城列出可选项，余额按货币匹配。多张可选卡时暂停自动代选 |
| 川蜀纪行 | 显示读取官方余额，确认购买时却读取背包，导致两处结果不同 | 手动解锁和买等级共用官方钻石余额，保留二次确认和价格检查。未知或不足时拒绝扣费。没有扩大其他商店的自动消费范围 |

## 验证和待处理项

- 后端在隔离目录使用 Node 测试运行器执行 `node --test --test-concurrency=4 --test-reporter=spec test/*.test.js`。修改前 1,453 项，1,411 项通过，42 项失败。修改后 1,461 项，1,451 项通过，10 项失败。按用例名称比对无新增失败。
- 修复了测试环境缺少组件、牧场状态、发送队列、旅行调度变量和作物名单等依赖的问题。黄金果实测试同时检查已登记的天山红枫和未登记编号。通过数变化包含测试环境修正。
- [独立回包测试](../test/official-parity.test.js) 使用合成二进制数据，避免单纯用同一份协议编码再解码。另见 [旅行结算](../test/pet-travel-proto.test.js)、[礼包](../test/dog-skill-gifts.test.js)、[黄金虫](../test/golden-bug.test.js)、[神秘商人](../test/mystery-panel-cache.test.js) 和 [战令](../test/travel-battle-pass-activity.test.js)。
- 前端 `npm run build` 成功，仍有 UnoCSS 图标解析警告。修改的后端业务 JS 及新增对照测试通过 ESLint。未做真实账号端到端或线上部署验证。

| 未通过项 | 结果与边界 |
| --- | --- |
| 文件权限 7 项 | Windows 返回的权限位与用例要求的 POSIX 0600、0700 不同，涉及资源记录、反馈、公告和微信提醒。未放宽权限断言 |
| 每日反馈符号链接 1 项 | `daily-feedback.test.js` 预期拒绝写入，实际 `flush()` 返回 true，仍须单独核查路径保护。现有断言中断于返回值，未证实外部文件遭写入 |
| 访问频率 1 项 | 测试要求 Enter 基础限额 16，当前实现为 24。未调整请求频率或放宽测试 |
| 活动作物快照 1 项 | `seed-footprint-repair.test.js` 的旧哈希与现有活动配置不同。历史基线后已有作物新增、经验及生长阶段调整，未用当前数据覆盖原基准，也未推定所有占地均正确 |

## 服务方法逐项对照

从 v92 主程序提取到 55 个 `gamepb` 服务、308 个不同的服务方法组合。以同一后端源文件中出现服务名且出现方法字符串或请求类型为筛选条件，32 个服务的 151 项有静态线索，157 项未匹配。另一个命名空间的留言板不计入此数。下表是进一步复核的索引，不宜换算成产品完成率。协议注册、只读检查、禁用分支都可能产生匹配，动态调用或跨文件封装也可能漏检。

| 官方服务 | 项目中有静态线索 | 未匹配 |
| --- | --- | --- |
| AceService | AntiData | — |
| AchieveService | — | GetScopeView · ClaimScopeLevel · ClaimGoalReward |
| ActivityService | List · GetGroup · Operate | SetSplashed |
| AnimalService | PlaceAnimal · TriggerProduce · HarvestRanch · StealProduce · GetRanchDetail · FeedAnimal · DonateAnimal | — |
| RanchService | PutHazard · CleanRanch · CleanAllRanch · GetRanchOpTimes · StrokeAnimal | — |
| AvatarFrameService | — | Equip · Unequip · UpdateEquip · AvatarFramesOwned · AvatarFramesEquiped · MarkAsViewed |
| BulletinBoardService | GetBulletinList · GetBulletinDetail | — |
| CardBookService | GetCardBook · UnlockCardByFragment · ClaimBookProgressReward · ClearNewCards · GetCardBookRedDot · GetFriendCardCounts · GetDailyQuota · GiftCard · RequestCard · GetCardInbox · ClaimCardGift · AgreeCardRequest · RejectCardRequest | — |
| CareerService | CareerInfoGet | — |
| CloseFriendService | GetCloseFriends · GetCloseFriendCandidates · ApplyCloseFriend · AcceptCloseFriend · RejectCloseFriend · DissolveCloseFriend · AcceptCloseFriendDissolve · RejectCloseFriendDissolve · GetCloseFriendApplications · SetCloseFriendRemark · CheckIntimacyWeeklyLimit · ClaimCloseFriendReward · SetCloseFriendPrivilegeSetting · GetCloseFriendInteractions | MarkCloseFriendCandidatesViewed · MarkCloseFriendApplicationsViewed · DismissIntimacyLimitTip · MarkCloseFriendInteractionsViewed |
| CollectionService | GetCollections · ClaimCollectionReward · UpgradeCollection · MarkCollectionViewed · SwitchSceneDisplay | ToggleCollectionWish · CancelCollectionWish · GetFriendCollections · LikeCollection · GetFriendCollectionDetail · GetCollectionDetail |
| DogService | GetDogInfo · DeployDog · WithdrawDog · ClaimSkillGifts | BuyAndActivateDog · ActivateDog · GetProtectLogs · AddFood · GetFriendFeedInfo · FeedFriendDog · ViewDog · SetDogCustomName · EquipDogSkin · MarkDogSkinViewed |
| EmailService | GetEmailList · ClaimEmail · BatchClaimEmail | ReadEmail · BatchReadEmail · BatchDeleteEmail |
| FriendService | SyncAll · GetAll · GetGameFriends · AcceptFriends · GetApplications · DelFriend · GetBriefInfo | SetTags · ReportInvitation · RejectFriends · SetBlockApplications · BlockFriend · UnblockFriend · GetBlockList · GetShareKey · GetWXRecommendations · GetWXRecommendationsPage · ApplyWXFriends · ApplyFriend |
| GiftCodeService | — | RedeemGiftCode |
| GiftService | — | UseGiftToken · QueryTransferStatus · CancelRedpacketTransfer |
| GlobalSceneService | PlayerSceneLogin | GetPlayerSceneInfo · SetDefaultScene |
| GuideService | — | SetCurrNode · GetInfo · SetWeakGuideNodeComplete · ClaimWeakGuideReward |
| HomesteadService | AllCells · ActivateFacility · UpgradeBuilding · GetFacilityDetail · GetBuildingList · CompleteBuildingUpgrade | RefreshCells · UnlockRegion · SpeedUpRegionUnlock · CompleteRegionUnlock · PlaceFacility · MoveFacility · RemoveFacility · GetFacilityInfo · SpeedUpBuildingUpgrade · MarkBuildingKnown |
| FeedMachineService | AddFeed | — |
| MainCityService | — | GetMainCityInfo · BuyBuilding · MarkGoodsKnown |
| IaaService | RequestAd | ReportAd · GetAdUnits |
| IllustratedService | GetIllustratedListV2 · ClaimAllRewardsV2 · GetRanchWeightScoreV2 · ClaimRanchWeightScoreRewardV2 | GetIllustratedLevelListV2 · ClearNewUnlockedFruitsV2 · GetRanchWeightRankV2 |
| InteractService | InteractRecords | GetInteractInfo · GetInteractSummary · DismissInteractPopup |
| ItemService | Bag · Sell · Use · BatchUse · CannelNew · GetBag · GetBagTab | LockItems · UnlockItems · GetRandomPackInfo |
| MallService | GetMallListBySlotType · Purchase · ClaimMonthCardReward · GetMonthCardInfos | GetMallProfiles |
| MarqueeService | — | GetMarquee |
| MiscService | — | GetFollowGiftStatus · SetFollowGiftStatus · ClaimFollowGift · MarkFollowGiftViewed · ReportWXBinding · GetQQBindingStatus · BindQQ |
| MutantService | — | GetSystemOpenInfo · ReadMutantBook |
| MysteryShopService | GetActiveNPC · Buy · Abandon | — |
| NudgeService | — | HandleNudgeResponse |
| OrderService | — | GetOrderPanel · SubmitOrder · RefreshOrder |
| PayService | GetRechargeInfo | GetDiamondItems · PayDiamond · PayDirectBuy |
| PlantService | AllLands · UnlockLand · UpgradeLand · Plant · WaterLand · WeedOut · Insecticide · Farming · Fertilize · Harvest · RemovePlant · PutWeeds · PutInsects · PutSocialItem · CheckCanOperate · CheckCanHelp | RefreshLands · CleanSocialItems · CleanFarmSocialEvent |
| QQGroupService | — | GetMyAuthGroups · GetRecommendGroups · BindCommunity · LeaveCommunity · GetBindInfo · GetCommunityInfo · ClaimCommunityReward |
| SSQQGroupService | — | RevokeAuth |
| QQVipService | RefreshVipInfo · ClaimQQVipRewards · GetQQVipRewardsStatus | GetDailyGiftStatus · ClaimDailyGift · MarkQQVipRedpointViewed |
| RandomDropService | — | GetActivityInfo · SetPosterShown |
| RechargeBonusService | — | GetConfig · GetPlayerData |
| RedPacketService | — | GetTodayClaimStatus · ClaimRedPacket |
| SeasonService | GetSeasonInfo · ClaimBattlePassRewards | BuyPremiumBattlePass · MarkSeasonOpeningShown |
| ShareService | CheckCanShare · ReportShare · ClaimShareReward | GetInviteInfo · GetInviteAward |
| ShopService | ShopProfiles · ShopInfo · BuyGoods · RotationShopInfo · RotationBuyGoods · RefreshShopInfo · RefreshShopBuy · RefreshShopRefresh | RotationShopClearRedpoint |
| SkinService | — | Equip · EquipSkinSet · SkinsOwned · SkinsEquipped · MarkAsViewed · SetSkinSetEffect · GetSkinEffectTypeParams · EquipSkinPart · GetFriendSkinsOwned |
| SolarTermsV2Service | — | GetSolarTermsV2 · ClaimSolarTermsV2 · AnswerSolarTerms · ClaimSolarSeason |
| SolarTermsService | GetSolarTerms · ClaimSolarTerms | GetSolarTermsRedDot |
| QQSubscribeService | — | GetQQSubscribeStatus |
| OpenPlatformSettingService | — | SetSubscribeMessageStatus · GetSubscribeMessageStatus |
| SSSystemOpenService | — | SSIsSystemUnlocked |
| TaskService | TaskInfo · ClaimTaskReward · BatchClaimTaskReward · ClientReportProgress · ClaimDailyReward | — |
| TravelService | GetTravelInfo · ClaimInitialItem · BuyGoods · PlaceItem · ClaimLetter · ClaimSettle · GetMap · GetDiaries · GetTravelRedDot · MarkRedDot | — |
| UicprotoxyService | — | ModerateText · BatchModerateText · ModeratePic · BatchModeratePic |
| UserService | Login · Heartbeat · BatchGetBasicInfo · ReportArkClick | PlayerLogin · SetDisplayInfo · Logout · ClientReportFlow · BatchClientReportFlow · Report · DeleteAccount · SetQQFriendRecommendAuthorized · SetUserSettings · GetUserSettings · ReportForeground · DecryptOpenData |
| VisitService | Enter · Leave · EnterHomestead · LeaveHomestead | — |
| WeatherService | — | GetWeatherStatus |
