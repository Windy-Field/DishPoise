/* 核心业务逻辑、持久化与 Vant 4 模板完整性自动化功能验证脚本 */

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var verifyReleaseFixes = require("./tests/logic/verify_release_fixes");
var verifyFoodData = require("./tests/logic/verify_food_data");
var verifyCore = require("./tests/logic/verify_core");
var verifyMotion = require("./tests/logic/verify_motion");
var verifyStudio = require("./tests/logic/verify_studio");
var verifyGeneratedRecipe = require("./tests/logic/verify_generated_recipe");
var verifyJournalLogic = require("./tests/logic/verify_journal_logic");
var verifyMarkdownLogic = require("./tests/logic/verify_markdown_logic");
var verifyPreferences = require("./tests/logic/verify_preferences");
var verifyKitchenDelta = require("./tests/logic/verify_kitchen_delta");
var verifyCookingPlan = require("./tests/logic/verify_cooking_plan");

var FRONTEND_DIR = path.join(path.dirname(__dirname), "frontend");

/* 按页面顺序读取自研模块，跳过需要浏览器的第三方库和挂载入口 */
function readFrontendScripts() {
  var htmlPath = path.join(FRONTEND_DIR, "index.html");
  var html = fs.readFileSync(htmlPath, "utf-8");
  var scriptPattern = /<script [^>]*?(?:src|data-library)="([^"?]+)[^"]*"/g;
  var files = [];
  var match = scriptPattern.exec(html);
  while (match) {
    var file = match[1];
    if (!file.startsWith("libs/") && file !== "scripts/app.js") {
      files.push(file);
    }
    match = scriptPattern.exec(html);
  }
  return files;
}

/*
 * 断言条件为真，失败时抛出带中文说明的异常
 * 参数 condition 为布尔条件，message 为失败说明
 */
function assertTrue(condition, message) {
  if (!condition) {
    throw new Error("断言失败：" + message);
  }
}

/*
 * 创建内存版 localStorage 模拟对象，用于在 Node 沙箱内测试持久化逻辑
 * 返回支持 getItem/setItem 的存储对象
 */
function createMockLocalStorage() {
  var storeMap = {};

  /* 按键读取已保存的值，没有记录时与浏览器一样返回空值 */
  function getItemByKey(key) {
    if (Object.prototype.hasOwnProperty.call(storeMap, key)) {
      return storeMap[key];
    }
    return null;
  }

  /* 按照浏览器的存储规则把值转成字符串 */
  function setItemByKey(key, value) {
    storeMap[key] = String(value);
  }

  return {
    getItem: getItemByKey,
    setItem: setItemByKey
  };
}

/*
 * 在独立沙箱中按页面加载顺序执行所有数据、业务服务与插画脚本
 * 返回沙箱上下文对象
 */
function createFrontendSandbox() {
  var mockStorage = createMockLocalStorage();
  var sandbox = {
    window: {
      markdownit: require("../frontend/libs/markdown-it.min.js"),
      localStorage: mockStorage
    },
    Math: Math,
    parseInt: parseInt,
    parseFloat: parseFloat,
    isNaN: isNaN,
    String: String,
    Boolean: Boolean,
    Array: Array,
    Number: Number,
    JSON: JSON,
    console: console
  };
  vm.createContext(sandbox);

  var index = 0;
  var scripts = readFrontendScripts();
  for (index = 0; index < scripts.length; index = index + 1) {
    var relPath = scripts[index];
    var fullPath = path.join(FRONTEND_DIR, relPath);
    var sourceCode = fs.readFileSync(fullPath, "utf-8");
    vm.runInContext(sourceCode, sandbox, { filename: relPath });
  }
  var curatedRecipes = sandbox.RECIPE_CURATED_LIBRARY;
  var searchPoolRecipes = sandbox.RECIPE_SEARCH_POOL;

  assertTrue(curatedRecipes.length === 54, "第一层应包含 54 道完整做法");
  assertTrue(searchPoolRecipes.length === 387, "第二层应包含 387 道完整做法");
  assertTrue(
    Object.keys(curatedRecipes[0]).length === Object.keys(searchPoolRecipes[0]).length,
    "第一层精选库与第二层检索池应使用完全相同的字段集"
  );

  var seenIds = Object.create(null);
  var allLayers = curatedRecipes.concat(searchPoolRecipes);
  assertTrue(allLayers.length === 441, "请核对现代菜谱总量");
  for (index = 0; index < allLayers.length; index = index + 1) {
    var rec = allLayers[index];
    assertTrue(rec.sourceType !== "historical", "现代菜谱库中不应包含古籍原文");
    assertTrue(!seenIds[rec.id], "现代菜谱存在重复编号：" + rec.id);
    seenIds[rec.id] = true;
    var cover = sandbox.resolveRecipeDisplayImage(rec);
    var file = path.join(FRONTEND_DIR, cover);
    assertTrue(fs.existsSync(file), "缺少匹配的菜谱封面 " + rec.name);
    for (var step of rec.steps) {
      for (var picture of step.images || []) {
        assertTrue(fs.existsSync(path.join(FRONTEND_DIR, picture.url)), "缺少步骤图 " + rec.name);
      }
    }
    for (var photoIndex = 0; photoIndex < rec.photos.length; photoIndex = photoIndex + 1) {
      var libraryPhoto = rec.photos[photoIndex];
      var libraryPhotoPath = path.join(FRONTEND_DIR, libraryPhoto.url);
      assertTrue(fs.existsSync(libraryPhotoPath), "统一菜谱离线图片不存在：" + libraryPhoto.url);
    }
  }
  return sandbox;
}

/* 用独立的页面状态验证统一菜谱列表、跟做范围和分页，避免依赖浏览器 */
function verifyHomeView(context) {
  var home = context.createHomeView();
  var page = home.data();
  page.userTasteProfile = context.clonePlainData(context.DEFAULT_USER_TASTE_PROFILE);
  page.selectedMarketIngredientId = "";
  page.cookHistory = [];
  page.accountState = context.DEFAULT_ACCOUNT_STATE;
  page.stockIndex = {};
  page.currentServings = 2;
  page.marketPrices = context.MARKET_PRICES_LIST;
  page.recipes = [];
  page.loadedLibraries = 1;
  var library = context.createLibraryView();
  page.modernRecipes = library.computed.modernRecipes.call(page);
  page.rankedEntries = home.computed.baseRanking.call(page).entries;
  page.mealRequest = context.parseMealRequest("");
  var candidates = home.computed.homeSearchCandidates;
  var list = candidates.call(page);
  page.filteredHomeEntries = list;
  var curated = home.computed.featuredChoices.call(page);
  assertTrue(list.length === page.rankedEntries.length, "完整列表不应隐藏参考做法");
  var baseCount = context.AI_EXTENDED_RECIPE_KB.length;
  assertTrue(page.rankedEntries.length === context.RECIPE_CURATED_LIBRARY.length + baseCount, "精选范围有误");
  assertTrue(curated.length > 0, "精选应展示有文字步骤的菜谱");
  for (var entry of curated) {
    assertTrue(!entry.recipe.reviewReason && entry.recipe.steps.length, "待补菜谱混入精选");
  }
  var limit = page.homeRecipeLimit;
  home.methods.handleLoadMoreHomeRecipes.call(page);
  assertTrue(page.homeRecipeLimit === limit * 2, "加载更多应追加一页");

  home.watch.homeRecipeCategory.call(page);
  assertTrue(page.homeRecipeLimit === limit, "切换分类应重置分页");
  page.loadedLibraries = 2;
  page.modernRecipes = library.computed.modernRecipes.call(page);
  page.rankedEntries = home.computed.baseRanking.call(page).entries;
  var firstId = page.rankedEntries[0].recipe.id;
  var modern = candidates.call(page);
  var expectedCount = context.RECIPE_CURATED_LIBRARY.length + context.RECIPE_SEARCH_POOL.length;
  assertTrue(modern.length === expectedCount + baseCount, "海量菜谱应包含两个现代菜谱库");
  assertTrue(page.rankedEntries[0].recipe.id === firstId, "搜索不能改变原推荐列表");
  page.homeQuickFilter = "new";
  var latest = candidates.call(page);
  assertTrue(latest.length === 300, "新菜应能单独查看");
  for (var item of latest) {
    assertTrue(item.recipe.sourceType === "everyday" && !item.recipe.reviewReason, "新菜必须可以跟做");
  }

}

/* 模拟只筛到一道菜时继续换一道，逐一核对所有抽签位置和不能推荐的菜 */
function verifyRandomFeature(app) {
  var home = app.createHomeView();
  var page = home.data();
  page.userTasteProfile = app.clonePlainData(app.DEFAULT_USER_TASTE_PROFILE);
  page.loadedLibraries = 2;
  page.recipes = app.RECIPES_DATA;
  var library = app.createLibraryView();
  page.modernRecipes = library.computed.modernRecipes.call(page);
  page.randomCandidates = home.computed.randomCandidates.call(page);
  assertTrue(page.randomCandidates.length === 451, "随机范围应包含全部可跟做菜谱");
  page.featuredEntry = { recipe: page.randomCandidates[0] };
  page.filteredHomeEntries = [page.featuredEntry];
  page.homeSearchQuery = page.featuredEntry.recipe.name;
  var count = page.randomCandidates.length - 1;
  var picks = new Set();
  var savedRandom = app.Math.random;
  var position = 0;

  /* 使用每个区间的中点，测试结果不会因随机种子不同而变化 */
  function sample() {
    return (position + 0.5) / count;
  }

  try {
    app.Math.random = sample;
    for (position = 0; position < count; position = position + 1) {
      home.methods.nextFeature.call(page);
      picks.add(page.randomDishId);
    }
  } finally {
    app.Math.random = savedRandom;
  }
  assertTrue(picks.size === count, "临时筛选和首页分页不应限制换一道");
  assertTrue(!picks.has(page.featuredEntry.recipe.id), "不能连续抽到当前菜");
  assertTrue(page.homeSearchQuery === page.featuredEntry.recipe.name, "抽签不改搜索条件");
  page.userTasteProfile.avoidIngredientIds = ["tomato"];
  var invalid = { name: "待补步骤", steps: [], id: "incomplete" };
  page.modernRecipes.push(invalid);
  var choices = home.computed.randomCandidates.call(page);
  for (var dish of choices) {
    assertTrue(dish !== invalid && !app.hasAvoidedIngredient(dish, ["tomato"]), "换一道要遵守忌口和完整性要求");
  }
}

/* 验证价签修改能保留用户录入的价格，且不影响其他食材 */
function verifyMarketView(context) {
  var market = context.createMarketView();
  var page = market.data();
  var first = page.marketPrices[0];
  var secondPrice = page.marketPrices[1].pricePerJin;
  var nextPrice = first.pricePerJin * 2;
  var item = context.updateMarketPrice(page.marketPrices, first.id, nextPrice);
  assertTrue(item.changePercent === 100, "价格翻倍时涨幅应为百分之百");
  assertTrue(page.marketPrices[1].pricePerJin === secondPrice, "不应修改其他食材的价格");
  page.marketPricesEdited = true;
  var snapshot = { reports: context.MARKET_REPORTS };
  market.methods.applyMarketSnapshot.call(page, snapshot);
  assertTrue(page.marketPrices[0].pricePerJin === nextPrice, "延迟返回的行情不应覆盖用户录入的价格");
}

/* 检查购物清单的合并、库存抵扣和缺少用量的原文保留 */
function verifyShopping(context) {
  var recipe = {
    id: "first", name: "测试番茄", baseServings: 2,
    ingredients: [
      { id: "tomato", name: "番茄", grams: 200 },
      { id: "salt", name: "盐", grams: null, amountText: "少许" }
    ],
    cookMinutes: 25
  };
  var meals = [{ recipe: recipe, servings: 2 }, { recipe: recipe, servings: 3 }];
  var foodId = context.kitchenIngredientId("西红柿");
  assertTrue(foodId === "tomato", "番茄应支持西红柿这个别名");
  var stock = context.indexStock([{ id: foodId, grams: 300 }]);
  var rows = context.buildShoppingList(meals, stock);
  assertTrue(rows.length === 2 && rows[0].missing === 200, "库存只能在汇总后扣减一次");
  assertTrue(rows[1].notes.length === 2 && !rows[1].missing, "无克重食材应当逐项保留原文");
  var tasks = context.buildParallelSchedule(meals, "00:10");
  assertTrue(tasks[0].label === "前一天 23:20" && tasks[1].label === "前一天 23:45",
    "跨午夜的两道整段操作即使有两口锅，也不能安排一个人同时完成");
}

/* 库存按克重分配，后一天采购要考虑前一天尚未补足的份量 */
function verifyKitchenFlowLogic(context) {
  var dish = {
    id: "dish", name: "番茄", baseServings: 2, cookMinutes: 25,
    ingredients: [{ id: "tomato", name: "番茄", grams: 300, isMain: true }]
  };
  var dates = ["2026-12-31", "2027-1-1"];
  var first = { date: dates[0], recipe: dish, servings: 2 };
  var second = { date: dates[1], recipe: dish, servings: 2 };
  var meals = [first, second];
  var stock = [{ id: "tomato", name: "番茄", grams: 120 }];
  var available = context.indexStock(stock);
  var match = context.stockMatch(dish, available, 2);
  assertTrue(match.found === 1 && match.enough === 0 && match.coverage === 0.4, "部分库存不能算作备齐");
  var rows = context.shoppingForDay(meals, available, dates, dates[1]);
  assertTrue(rows[0].carry === 180 && rows[0].missing === 480, "同一份库存不能重复抵扣");
  rows = context.priceShoppingRows(rows, [{ id: "tomato", pricePerJin: 5 }]);
  assertTrue(rows[0].cost === 4.8, "买菜金额应按缺口折算");
  var today = context.buildShoppingList([first], available);
  var draft = { id: today[0].id, actualGrams: 500, pack: "250g×2盒", paidYuan: "6.00" };
  var records = context.purchaseReceipt(today, [draft], dates[0]);
  assertTrue(records[0].missing === 180 && records[0].paidFen === 600 && records[0].pack === "250g×2盒", "实购明细应保留缺口与实付");
  var received = context.receivePurchases(stock, records);
  assertTrue(received[0].grams === 620 && context.usedStock(received, dish, 2).stock[0].grams === 320, "整包入库后只扣菜谱用量");
  var note = { id: draft.id, grams: 700, checkedGrams: 700 };
  var rest = context.remainingPurchases([note], records);
  assertTrue(rest[0].grams === 200 && !rest[0].checkedGrams && note.grams === 700, "未买足的手写需求应保留并取消勾选");
  draft.paidYuan = "6.123";
  assertTrue(context.purchaseReceipt(today, [draft], dates[0]) === null, "金额最多两位小数");
  draft.paidYuan = "";
  draft.actualGrams = 100;
  var partial = context.purchaseReceipt(today, [draft], dates[0]);
  var less = context.receivePurchases(stock, partial);
  assertTrue(partial[0].paidFen === null && context.buildShoppingList([first], context.indexStock(less))[0].missing === 80, "少买后应只显示剩余缺口");
  draft.actualGrams = 0;
  assertTrue(context.purchaseReceipt(today, [draft], dates[0]) === null, "实购重量必须大于零");
  var updated = context.receivePurchases(stock, rows);
  assertTrue(stock[0].grams === 120 && updated[0].grams === 600, "确认前不能修改原库存");
  assertTrue(context.buildShoppingList(meals, context.indexStock(updated)).length === 0, "入库后不应重复采购");
  var usage = context.usedStock(updated, dish, 2);
  assertTrue(usage.stock[0].grams === 300 && updated[0].grams === 600, "出锅扣减要按实际人数计算");
  first.done = true;
  assertTrue(context.buildShoppingList(meals, context.indexStock(usage.stock)).length === 0, "已出锅的菜单不再参与备料");
  assertTrue(context.usedStock(stock, dish, 2).stock.length === 0, "库存不能为负");
  rows[0].missing = context.STOCK_GRAMS_LIMIT;
  assertTrue(context.receivePurchases(stock, rows) === null, "入库超限应保留原库存");
  assertTrue(context.buildParallelSchedule(meals, "25:90").length === 0, "无效时间不能生成提醒");
  var tasks = context.buildParallelSchedule(meals, "00:10", true);
  assertTrue(tasks.length === 1 && tasks[0].label === "前一天 23:45", "不应再为已做完的菜排时间");
  assertTrue(tasks[0].startsAt === new Date(2026, 11, 31, 23, 45).getTime(), "跨年提醒日期错误");
  var extra = { date: dates[1], recipe: { name: "炒蛋", cookMinutes: 10 } };
  var serial = context.buildParallelSchedule([second, extra], "18:30", true);
  assertTrue(serial[0].label === "17:53" && serial[1].label === "18:18" && serial[1].firstStep === "wash",
    "一口锅应预留两分钟洗锅，在第二道菜的第一步开始前提醒");
  assertTrue(context.kitchenClockLabel(-1500) === "提前 2 天 23:00", "长时间备料要显示正确的天数");
}

/* 只改变这顿饭的时间和采购意向，检查口味关闭后不会继续调整顺序 */
function verifyDinnerRanking(app) {
  var day = "2026-12-14";
  var tomato = app.findRecipeInList(app.RECIPES_DATA, "tomato_egg");
  var fish = app.findRecipeInList(app.RECIPES_DATA, "steamed_bass");
  var meal = { recipe: tomato, recipeId: tomato.id, name: tomato.name, date: day, servings: 2 };
  var preferences = { budget: 35, recent: [], servings: 2, skill: "beginner" };
  var taste = app.clonePlainData(app.DEFAULT_USER_TASTE_PROFILE);
  var entries = app.rankRecipesForUser([fish, tomato], taste, [], "", preferences);
  var page = {
    baseRanking: { entries: entries, preferences: preferences },
    currentMinute: new Date(2026, 11, 14, 18, 15).getTime() / app.MINUTE_MS,
    currentServings: 2, stockIndex: {}, marketPrices: [], handwritten: [],
    timedMeals: [], dinnerSettings: {}, userTasteProfile: taste,
    accountState: { dailyBudgetYuan: 35 }
  };
  var initial = app.dinnerContext(page, day);
  assertTrue(initial.minutes === null, "没有设置开饭时间时不要擅自限时");
  page.dinnerSettings[day] = { time: "18:30", singlePot: false };
  var limited = app.rankForDinner(page, day);
  assertTrue(limited[0].recipe.id === tomato.id && limited[1].tooLate, "只剩 15 分钟应优先短时菜");
  assertTrue(!limited[1].recommended, "时间不足的菜仍可搜到但不应标为推荐");
  page.handwritten = [{ id: "tomato", name: "番茄", grams: 300 }];
  var wanted = app.rankForDinner(page, day);
  assertTrue(wanted[0].totalScore > limited[0].totalScore, "手写主料应影响选菜");
  assertTrue(wanted[0].stockMatch.found === 0, "打算买不代表冰箱里已经有");
  page.stockIndex.tomato = 350;
  page.timedMeals = [meal];
  page.dinnerSettings[day].singlePot = true;
  var scheduled = app.dinnerContext(page, day);
  assertTrue(scheduled.minutes === 5 && scheduled.stock.tomato === 50, "一口锅要预留烹饪时间和食材");
  assertTrue(page.stockIndex.tomato === 350, "排菜不能提前扣库存");
  assertTrue(app.dinnerContext(page, "2026-12-15").minutes === null, "今天限时不影响明天");
  taste.personalized = false;
  assertTrue(app.rankForDinner(page, day) === entries, "推荐关闭后保留原始次序");
  var shopping = app.buildShoppingList([meal], {});
  var combined = app.includeHandwritten(shopping, [{ id: "tomato", name: "番茄", grams: 420 }]);
  assertTrue(combined.length === shopping.length && combined[0].missing === 420, "同一种食材不重复买");
  assertTrue(shopping[0].missing === 300, "手写清单不能修改原菜单");
}

/* 对比自然语言与普通菜名，防止不完整数据进入限时、限价结果 */
function verifySearchIntent(context) {
  var recipe = context.RECIPES_DATA[1];
  var entry = { recipe: recipe, hasPriceEstimate: true, estimatedYuan: 8 };
  var request = context.parseMealRequest("西红柿 鸡蛋 20分钟内 10元 不吃辣");
  assertTrue(context.matchesMealRequest(entry, request), "应该找到番茄炒蛋");
  entry.estimatedYuan = 11;
  assertTrue(!context.matchesMealRequest(entry, request), "不应推荐超预算菜谱");
  entry.hasPriceEstimate = false;
  assertTrue(!context.matchesMealRequest(entry, request), "价格未知时不能当作零元");
  var query = context.parseMealRequest("红烧肉");
  assertTrue(query.keyword === "红烧肉", "普通菜名搜索不应被拆散");
  var library = context.createLibraryView();
  var page = { recipes: context.RECIPES_DATA, loadedLibraries: 2 };
  var modern = library.computed.modernRecipes.call(page);
  var stock = context.indexStock([{ id: "tomato", grams: 200 }]);
  var options = { stock: stock, servings: 2, recent: [] };
  var profile = context.clonePlainData(context.DEFAULT_USER_TASTE_PROFILE);
  profile.avoidIngredientIds = ["egg"];
  var ranked = context.rankRecipesForUser(modern, profile, context.MARKET_PRICES_LIST, "", options);
  for (var index = 0; index < ranked.length; index = index + 1) {
    var current = ranked[index];
    assertTrue(!context.hasAvoidedIngredient(current.recipe, ["egg"]), "全库排序不得绕过忌口");
    if (index > 0) {
      assertTrue(ranked[index - 1].totalScore >= current.totalScore, "推荐顺序应按全库综合分排列");
    }
  }
  var days = context.buildMealDays();
  var week = context.suggestWeek(ranked, days, [], 2, 35);
  assertTrue(week.length === 7, "自动安排应补齐七天");
  for (var meal of week) {
    var chosen = context.findRecipeInList(modern, meal.recipeId);
    assertTrue(context.canRecommendRecipe(chosen), "自动菜单应排除待补菜谱");
  }
  var unchanged = context.suggestWeek(ranked, days, week, 2, 35);
  assertTrue(unchanged.length === 0, "重复规划不能覆盖已有安排");
}

/* 每个计时器按自己的结束时刻推进，已经完成的任务不会重复提醒 */
function verifyIndependentTimers(context) {
  assertTrue(context.formatClockSeconds(45) === "00:45", "短计时按分秒显示");
  assertTrue(context.formatClockSeconds(3600) === "1:00:00", "整点计时的分秒都应归零");
  assertTrue(context.formatClockSeconds(5407) === "1:30:07", "长计时应区分小时、分钟和秒");
  assertTrue(context.formatClockSeconds(43200) === "12:00:00", "泡豆过夜的计时应显示十二小时");
  var first = { status: "running", endsAt: 5000, remainingSeconds: 5 };
  var second = { status: "paused", endsAt: 5000, remainingSeconds: 3 };
  assertTrue(!context.advanceTimer(first, 2000) && first.remainingSeconds === 3, "校时结果有误");
  assertTrue(context.advanceTimer(first, 7000), "后台恢复后应立即结束超时任务");
  assertTrue(!context.advanceTimer(first, 8000), "同一任务不得重复提示");
  context.advanceTimer(second, 8000);
  assertTrue(second.remainingSeconds === 3, "暂停时继续保留剩余时间");
}

/* 检查不同计量单位和无效价签，不使用上一次的值填补缺失读数 */
function verifyTagsAndImages(context) {
  var prices = context.MARKET_PRICES_LIST;
  var tag = context.parsePriceTag("西红柿 总价 12.50 元 净重 500 g", prices);
  assertTrue(tag.ingredientId === "tomato" && tag.price === 12.5 && tag.grams === 500, "盒装价签解析失败");
  var kilo = context.parsePriceTag("青椒 7.60元/公斤", prices);
  assertTrue(kilo.grams === 1000 && kilo.price === 7.6, "每公斤单价解析失败");
  var packs = ["250g×2盒", "2盒 * 250克", "０．２５ＫＧ ｘ ２袋", "500g"];
  for (var pack of packs) {
    var combo = context.parsePriceTag("西红柿 " + pack + "，合计6元", prices);
    assertTrue(combo.grams === 500 && context.convertTagToPricePerJin(combo.price, combo.grams) === 6, "组合装重量错误 " + pack);
  }
  var small = context.parsePriceTag("西红柿 400g，5.75 元", prices);
  assertTrue(context.convertTagToPricePerJin(small.price, small.grams) === 7.19, "散装单价应按分取整");
  var choice = context.parsePriceTag("番茄 250g×2盒 原价9元 折扣价7元 会员价12元/公斤", prices);
  assertTrue(choice.price === "" && choice.grams === "" && choice.offers.length === 3, "价格有歧义时应等待选择");
  assertTrue(choice.offers[1].grams === 500 && choice.offers[2].grams === 1000, "选择报价时应保留对应单位");
  var gift = context.parsePriceTag("番茄 250g 买二送一 6元", prices);
  assertTrue(gift.price === "" && gift.grams === "" && gift.hint.includes("买赠"), "不能默认赠品与商品同重");
  var perBox = context.parsePriceTag("250g×2盒 6元/盒", prices);
  assertTrue(perBox.grams === 250 && perBox.price === 6, "每盒价格不能套用到整组");
  var labels = ["250g/盒×2盒，合计6元", "2盒×250g/盒，合计6元", "每盒250g，2盒6元", "250g/盒 2盒装，合计6元"];
  for (var label of labels) {
    var group = context.parsePriceTag(label, prices);
    assertTrue(group.grams === 500 && group.price === 6, "整组标价应按两盒总重计算 " + label);
  }
  var twoPrices = context.parsePriceTag("250g×2盒，每盒3元，会员价5元/2盒", prices);
  assertTrue(twoPrices.price === "" && twoPrices.offers.length === 2, "单盒与整组报价应供用户选择");
  assertTrue(twoPrices.offers[0].grams === 250 && twoPrices.offers[0].price === 3, "单盒报价只对应一盒");
  assertTrue(twoPrices.offers[1].grams === 500 && twoPrices.offers[1].price === 5, "会员价对应两盒");
  assertTrue(context.parsePriceTag("250g×2 6元/盒", prices).grams === "", "包装单位不明确时应手动核对");
  assertTrue(context.parsePriceTag("250g/盒×2袋，合计6元", prices).grams === "", "盒与袋的规格不能混算");
  assertTrue(context.parsePriceTag("番茄 200g 500g 6元", prices).grams === "", "多个净重不能只取第一个");
  var unknown = context.parsePriceTag("未识别", prices);
  assertTrue(unknown.price === "" && unknown.grams === "", "未知重量和单价必须留空");
  var shrimp = context.findRecipeInList(context.RECIPE_CURATED_LIBRARY, "howtocook_65787a402898eee6");
  assertTrue(shrimp.ingredients[0].grams === 200, "应保留原文的大虾参考克重");
  assertTrue(shrimp.tools.includes("平底煎锅"), "平底煎锅应放在工具栏");
  var order = context.buildShoppingList([{ recipe: shrimp, servings: 1 }], {});
  for (var index = 0; index < order.length; index = index + 1) {
    assertTrue(!shrimp.tools.includes(order[index].name), "购物清单不应含厨具");
  }
  var names = Object.keys(context.PHOTO_CREDITS);
  for (var photoIndex = 0; photoIndex < names.length; photoIndex = photoIndex + 1) {
    var credit = context.PHOTO_CREDITS[names[photoIndex]];
    var fullPath = path.join(FRONTEND_DIR, credit.url);
    assertTrue(fs.existsSync(fullPath) && credit.source && credit.author && credit.license, "缺少实拍图或署名");
  }
}

/* 检查点选两端、取消和范围内等分，避免推荐偷偷偏向中间档 */
function verifyTasteRanges(context) {
  var profile = context.clonePlainData(context.DEFAULT_USER_TASTE_PROFILE);
  var match = context.computeTasteMatchScore;
  assertTrue(match(profile, { spicy: 75 }) === null, "没有口味要求时不显示百分比");
  context.applyTasteLevelSelection(profile, "spiceLevel", 1);
  context.applyTasteLevelSelection(profile, "spiceLevel", 3);
  assertTrue(profile.ranges.spiceLevel.join() === "1,3", "微辣到重辣应连成一段");
  var points = context.buildRadarDataPoints(profile, 106, 98, 64);
  assertTrue(points.length === 3, "雷达图应含微辣、中辣、重辣三个点");
  for (var spicy of [50, 62, 75, 100]) {
    assertTrue(match(profile, { spicy: spicy }) === 100, "范围内任何辣度都同样合适");
  }
  assertTrue(match(profile, { spicy: 25 }) < match(profile, { spicy: 40 }), "越远离范围扣分越多");
  assertTrue(match(profile, { savory: 90 }) === null, "缺少所选维度时，匹配分应为空");
  profile.avoidIngredientIds = ["shrimp"];
  var feedback = ["too_spicy", "too_salty"];
  var updated = context.applyCookingFeedbackToProfile(profile, context.RECIPES_DATA[0], 3, feedback);
  assertTrue(updated.spicy < profile.spicy && updated.savory < profile.savory, "能同时记录偏辣和偏咸");
  assertTrue(updated.ranges.spiceLevel.join() === "1,3", "评价后仍保留用户手动选择的范围");
  assertTrue(match(updated, { spicy: 50 }) === 100, "自评不能降低区间内档位的分数");

  /* 点两次同一档可以回到未选择状态 */
  context.applyTasteLevelSelection(profile, "spiceLevel", 1);
  context.applyTasteLevelSelection(profile, "spiceLevel", 3);
  assertTrue(context.resolveTasteLevelIndex("spiceLevel", profile) === 2, "两边各缩一档后只剩中辣");
  context.applyTasteLevelSelection(profile, "spiceLevel", 2);
  assertTrue(!profile.ranges.spiceLevel, "再次点击唯一的档位应取消选择");
  context.saveUserTasteProfile(profile);
  var restored = context.loadUserTasteProfile();
  assertTrue(context.tasteSelectionState(restored.ranges) === "empty", "重新打开不补选默认值");
  assertTrue(restored.avoidIngredientIds[0] === "shrimp", "取消口味不清除忌口");
}

/* 验证快捷搭配的连续范围以及全部喜欢时的推荐顺序 */
function verifyTastePresets(context) {
  var profile = context.clonePlainData(context.DEFAULT_USER_TASTE_PROFILE);
  profile.presetIds = ["home_classic", "spicy_wok"];
  var ranges = context.activeTasteRanges(profile);
  assertTrue(ranges.spiceLevel.join() === "1,3", "多选搭配时保留两个端点之间的档位");
  context.setTasteRange(profile, "spiceLevel", null);
  assertTrue(profile.presetIds.length === 0 && profile.ranges.saltLevel, "改动某一行时保留其他搭配结果");
  var recipes = context.RECIPES_DATA;
  var prices = context.MARKET_PRICES_LIST;
  var original = context.rankRecipesForUser(recipes, context.DEFAULT_USER_TASTE_PROFILE, prices, "");
  profile.ranges = context.allTasteRanges();
  var unrestricted = context.rankRecipesForUser(recipes, profile, prices, "");
  assertTrue(context.tasteSelectionState(profile.ranges) === "all", "所有行都选满应显示都喜欢");
  assertTrue(original.length === unrestricted.length, "全选不减少菜谱数量");
  for (var index = 0; index < original.length; index = index + 1) {
    var entry = unrestricted[index];
    assertTrue(entry.tasteMatch === null, "选择都喜欢时，匹配分应为空");
    assertTrue(entry.recipe.id === original[index].recipe.id, "全选和未选的推荐顺序应相同");
    assertTrue(entry.totalScore === original[index].totalScore, "全选和未选的得分应相同");
  }
}

/* 逐道确认调料分配和整菜总量一致，避免把同一份调料重复加两次 */
function verifyStepPortions(context) {
  var recipes = context.RECIPES_DATA.concat(context.AI_EXTENDED_RECIPE_KB);
  var cooking = context.createCookingView();
  for (var dish of recipes) {
    var totals = {};
    for (var step of dish.steps) {
      var page = { activeRecipe: dish, currentServings: 4, activeStep: step };
      var portions = cooking.computed.stepAdditions.call(page);
      assertTrue(portions.length === Object.keys(step.addGrams).length, dish.name + "含未列出的调料");
      for (var portion of portions) {
        assertTrue(portion.grams > 0, dish.name + "用量须大于零");
        var amount = totals[portion.id] || 0;
        totals[portion.id] = amount + portion.grams;
      }
    }
    for (var item of dish.ingredients) {
      assertTrue(totals[item.id] === item.grams * 2, dish.name + "分次用量不符 " + item.name);
    }
    for (var servings of [1, 2, 4, 12]) {
      verifyGuideAmounts(context, cooking.computed, dish, servings);
    }
  }

  var tomato = context.findRecipeInList(recipes, "tomato_egg");
  var form = context.createEditorFormFromRecipe(tomato);
  form.name = "我的番茄炒蛋";
  var renamed = context.normalizeRecipeEditorForm(form);
  assertTrue(renamed.data.steps[0].addGrams.salt === 1, "改名后仍需保存分次用量");
  form.steps[0].action = "番茄切片，鸡蛋打散";
  var changed = context.normalizeRecipeEditorForm(form);
  assertTrue(!changed.data.steps[0].addGrams, "修改配方后应清掉原来的调料分配");
}

/* 逐一核对家用版的正文、量具、备料合计和动作片名 */
function verifyBeginnerGuides(context) {
  var library = context.RECIPE_CURATED_LIBRARY.concat(context.RECIPE_SEARCH_POOL);
  var cooking = context.createCookingView().computed;
  var count = 0;
  var steps = 0;
  for (var dish of library) {
    assertTrue(context.canRecommendRecipe(dish), "菜谱缺少完整做法 " + dish.name);
    count = count + 1;
    assertTrue(dish.baseServings === 2 && dish.cookMinutes > 0, "家用版缺少基准份量或时间 " + dish.name);
    var seconds = 0;
    for (var step of dish.steps) {
      steps = steps + 1;
      seconds = seconds + step.timerSeconds;
      assertTrue(step.title && step.heat && step.action, dish.name + "步骤字段缺失");
      var clips = context.buildCookingSequence(step);
      assertTrue(clips.length === step.clips.length && clips.length > 0, dish.name + "动作示范不完整");
      for (var clip of clips) {
        assertTrue(Boolean(context.MOTION_GUIDES[clip.name]), "缺少演示片 " + clip.name);
      }
    }
    assertTrue(seconds <= dish.cookMinutes * 60, dish.name + "计时合计超过总时长");
    for (var servings of [1, 2, 3, 4, 12]) {
      verifyGuideAmounts(context, cooking, dish, servings);
    }
  }
  for (var featured of context.RECIPES_DATA.concat(context.AI_EXTENDED_RECIPE_KB)) {
    for (var size of [1, 2, 3, 4, 12]) {
      verifyGuideAmounts(context, cooking, featured, size);
    }
  }
  assertTrue(count === 441, "请逐一检查 441 道两人份家用菜谱");
  console.log("家用版菜谱", count, "核对步骤", steps);
}

/* 用当前人数逐字核对每次投放，并确认所有原料都进入了步骤 */
function verifyGuideAmounts(context, cooking, dish, servings) {
  var totals = {};
  var state = { activeRecipe: dish, currentServings: servings };
  for (var step of dish.steps) {
    state.activeStep = step;
    state.stepAdditions = cooking.stepAdditions.call(state);
    var text = cooking.stepInstructions.call(state);
    for (var food of state.stepAdditions) {
      var label = food.name + " " + food.grams + " 克";
      assertTrue(text.includes(label), dish.name + "正文用量不符 " + label);
      var previous = totals[food.id] || 0;
      totals[food.id] = previous + food.grams;
    }
  }
  var recipeFoods = context.getMeasuredRecipeIngredients(dish, servings);
  for (var item of recipeFoods) {
    var gap = Math.abs(totals[item.id] - item.grams);
    assertTrue(gap < 0.001, dish.name + "食材总量不符 " + item.name);
  }
}

/* 用旧版收藏的副本验证待补做法不会混入菜单，正式数据必须完整 */
function verifyRecipeReview(context) {
  var entries = context.buildRecipeSearchCatalog().items;
  for (var entry of entries) {
    assertTrue(context.canRecommendRecipe(entry.recipe), "相似菜谱候选含待补做法");
  }
  var example = context.clonePlainData(context.RECIPE_SEARCH_POOL[0]);
  example.reviewReason = "食盐的使用步骤待补充";
  assertTrue(!context.canRecommendRecipe(example), "不能推荐漏写调料的旧做法");
  var blocked = [{ recipe: example, totalScore: 999 }];
  var choice = context.chooseDinner(blocked, new Set(), {}, 35);
  assertTrue(choice === null, "待补的高分菜也不能入选自动菜单");
  var saved = context.filterHomeRecipeEntries(blocked, "", "all", [example.id], "全部", "saved");
  assertTrue(saved.length === 1, "此前收藏的待补菜谱仍可查看");
  var noodles = entries.find(isScallionNoodles);
  assertTrue(noodles.recipe.cookMinutes === 25, "葱油拌面的家用版总时长应包含熬葱油和煮面");
  var oil = context.findRecipeInList(noodles.recipe.ingredients, "cooking_oil");
  assertTrue(oil.grams === 30, "葱油拌面按本餐用油，不能把整批油都倒进面里");
}

/* 按菜名定位带有明确用油量的导入样例 */
function isScallionNoodles(entry) {
  return entry.recipe.name === "葱油拌面";
}

/* 运行原有业务检查和页面模块回归测试 */
function runAllVerifications() {
  var ctx = createFrontendSandbox();
  verifyKitchenDelta(ctx);
  verifyCookingPlan(ctx);
  verifyPreferences(ctx);
  verifyStudio(ctx, verifyGuideAmounts);
  verifyGeneratedRecipe(ctx);
  verifyHomeView(ctx);
  verifyRandomFeature(ctx);
  verifyJournalLogic(ctx);
  verifyMarkdownLogic(ctx);
  verifyMarketView(ctx);
  verifyFoodData(ctx);
  verifyReleaseFixes(ctx);
  verifyShopping(ctx);
  verifyKitchenFlowLogic(ctx);
  verifyDinnerRanking(ctx);
  verifySearchIntent(ctx);
  verifyIndependentTimers(ctx);
  verifyTagsAndImages(ctx);
  verifyMotion(ctx);
  verifyStepPortions(ctx);
  verifyRecipeReview(ctx);
  verifyBeginnerGuides(ctx);
  console.log("KITCHEN_TESTS_PASSED: shopping, search, ranking, planning, timers, OCR and photos");

  verifyTasteRanges(ctx);
  verifyTastePresets(ctx);
  verifyCore(ctx);
  console.log("ALL_FUNCTIONAL_TESTS_PASSED: 12/12 core checks verified.");
}

runAllVerifications();
