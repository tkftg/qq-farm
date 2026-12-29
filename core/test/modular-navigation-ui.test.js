const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_SRC = path.resolve(__dirname, '../../web/src');

function readWebFile(relPath) {
  return fs.readFileSync(path.join(WEB_SRC, relPath), 'utf8');
}

test('侧边栏主导航拆分为农场、牧场、餐厅、宠物旅行独立板块，旧商城/图鉴/分析/个人保持深链接兼容隐藏', () => {
  const menuSource = readWebFile('router/menu.ts');
  assert.match(menuSource, /path:\s*'farm'[\s\S]*?label:\s*'农场'/);
  assert.match(menuSource, /path:\s*'pasture'[\s\S]*?label:\s*'牧场'/);
  assert.match(menuSource, /path:\s*'restaurant'[\s\S]*?label:\s*'餐厅'/);
  assert.match(menuSource, /path:\s*'pet-travel'[\s\S]*?label:\s*'宠物旅行'/);

  for (const legacyPath of ['personal', 'shop', 'illustrated', 'analytics']) {
    const re = new RegExp(`path:\\s*'${legacyPath}'[\\s\\S]{0,220}?showInNav:\\s*false`);
    assert.match(menuSource, re, `${legacyPath} 应保留路由但不在侧边栏一级菜单展示`);
  }
});

test('四大业务板块各自内聚本模块功能与专属自动开关，互不混杂', () => {
  const farmView = readWebFile('views/Farm.vue');
  const pastureView = readWebFile('views/Pasture.vue');
  const restaurantView = readWebFile('views/Restaurant.vue');
  const restaurantPanel = readWebFile('components/RestaurantPanel.vue');
  const petTravelView = readWebFile('views/PetTravel.vue');

  // 农场板块收纳农田、开关与选种、商城、图鉴、种植分析、背包、任务、工具，不混入牧场/餐厅/宠物旅行面板
  assert.match(farmView, /FarmModuleSettingsPanel/);
  assert.match(farmView, /农场商城/);
  assert.match(farmView, /作物图鉴/);
  assert.match(farmView, /种植分析/);
  assert.doesNotMatch(farmView, /PasturePanel|RestaurantPanel|PetTravelPanel/);

  // 牧场板块包含牧场经营与牧场专属开关策略
  assert.match(pastureView, /PasturePanel/);
  assert.match(pastureView, /PastureModuleSettingsPanel/);

  // 餐厅板块内置内联自动开关与独立自动开关子页，且移除重复塞入的活动子标签
  assert.match(restaurantView, /RestaurantPanel/);
  assert.match(restaurantPanel, /toggleRestaurantAuto\('restaurant_clean'/);
  assert.match(restaurantPanel, /key:\s*'automation',\s*label:\s*'自动开关'/);
  assert.doesNotMatch(restaurantPanel, /key:\s*'activities',\s*label:\s*'活动'/);

  // 宠物旅行板块包含旅行经营与旅行专属开关策略
  assert.match(petTravelView, /PetTravelPanel/);
  assert.match(petTravelView, /PetTravelModuleSettingsPanel/);
});

test('活动中心按农场活动、餐厅活动、宠物旅行活动分板块切换，集中承载餐厅四大活动', () => {
  const activityView = readWebFile('views/Activity.vue');
  const restaurantActPanel = readWebFile('components/activity/RestaurantActivitiesPanel.vue');

  assert.match(activityView, /label:\s*'农场活动'/);
  assert.match(activityView, /label:\s*'餐厅活动'/);
  assert.match(activityView, /label:\s*'宠物旅行活动'/);
  assert.match(activityView, /RestaurantActivitiesPanel/);

  assert.match(restaurantActPanel, /开业大吉/);
  assert.match(restaurantActPanel, /爆单计划/);
  assert.match(restaurantActPanel, /餐厅相聚/);
  assert.match(restaurantActPanel, /新手红包/);
  assert.match(restaurantActPanel, /restaurant_activity_signin/);
  assert.match(restaurantActPanel, /restaurant_activity_boom_plan/);
  assert.match(restaurantActPanel, /restaurant_activity_reunion/);
});

test('首页概览包含餐厅分区、餐厅概览卡片与餐厅经营摘要', () => {
  const dashboardView = readWebFile('views/Dashboard.vue');
  assert.match(dashboardView, /useRestaurantStore/);
  assert.match(dashboardView, /key:\s*'restaurant',\s*label:\s*'餐厅'/);
  assert.match(dashboardView, /restaurant-overview/);
  assert.match(dashboardView, /餐厅菜品槽位/);
  assert.match(dashboardView, /经营摘要 · 餐厅/);
});
