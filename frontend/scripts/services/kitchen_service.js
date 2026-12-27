/* 统一库存、菜单和购物清单中的用量，缺少克重时保留原文 */
var KITCHEN_KEYS = {
  stock: "recipe_stock_v1",
  plan: "recipe_plan_v1",
  checks: "recipe_checks_v1",
  prices: "recipe_prices_v1",
  notes: "recipe_personal_notes_v1",
  timers: "recipe_timers_v1",
  dinner: "recipe_dinner_v1"
};

// 菜单展示天数和每日默认晚饭时间，时间输入使用 24 小时制
var WEEK_LENGTH = 7;
var DEFAULT_DINNER_TIME = "18:30";
var MINUTES_IN_DAY = 1440;
var DINNER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
// 自动排菜时，主料重复和未标用时分别扣多少分
var MENU_REPEAT_PENALTY = 13;
var MENU_MISSING_TIME_PENALTY = 9;
var DAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
// 盐、油等常备调料不用于判断主料重复或冰箱匹配
var STAPLE_IDS = ["salt", "cooking_oil", "sugar", "soy_sauce", "vinegar", "water", "starch", "msg", "cooking_wine"];

/* 库存换算保留两位小数，避免多次扣减产生浮点尾差 */
var STOCK_PRECISION = 100;
var unknownFoodNames = new Map();
// 同一原料加工前后重量会变，库存、菜单和采购都按称重时的状态匹配
var FOOD_FORMS = {
  生米: "rice", 大米: "rice", 粳米: "rice", 白米饭: "cooked_rice", 米饭: "cooked_rice",
  熟米饭: "cooked_rice", 剩米饭: "cooked_rice", 隔夜饭: "cooked_rice", 隔夜米饭: "cooked_rice",
  糙米: "brown_rice", 糙米饭: "cooked_brown_rice", 熟糙米饭: "cooked_brown_rice",
  藜麦: "quinoa", 熟藜麦: "cooked_quinoa", 干木耳: "dry_wood_ear", 干黑木耳: "dry_wood_ear",
  水发木耳: "wood_ear", 泡发木耳: "wood_ear", 鲜木耳: "wood_ear",
  干香菇: "dry_shiitake", 鲜香菇: "shiitake", 水发香菇: "soaked_shiitake",
  银耳: "tremella", 干银耳: "tremella", 泡发银耳: "soaked_tremella", 水发银耳: "soaked_tremella",
  干腐竹: "yuba", 泡发腐竹: "soaked_yuba", 水发腐竹: "soaked_yuba",
  干海带: "dry_kelp", 鲜海带: "kelp", 水发海带: "soaked_kelp", 泡发海带: "soaked_kelp",
  千张: "tofu_sheets", 百叶: "tofu_sheets", 千张结: "tofu_sheets", 豆腐皮: "tofu_skin",
  干面条: "noodles", 挂面: "noodles", 鲜面条: "fresh_noodles", 熟面条: "cooked_noodles",
  马苏里拉芝士: "mozzarella", 马苏里拉奶酪: "mozzarella"
};

/* 旧记录可能有相同编号，但名称仍能区分干湿状态 */
function foodForm(name) {
  if (Object.prototype.hasOwnProperty.call(FOOD_FORMS, name)) {
    return FOOD_FORMS[name];
  }
  return "";
}

/* 读取时合并旧的同义名称，保留原始存档直到用户实际修改库存 */
function stockByForm(rows) {
  var result = [];
  var indexed = new Map();
  for (var item of rows) {
    var id = foodForm(item.name) || item.id;
    var previous = indexed.get(id);
    if (previous) {
      previous.grams = roundStockGrams(previous.grams + item.grams);
    } else {
      var row = Object.assign({}, item, { id: id });
      indexed.set(id, row);
      result.push(row);
    }
  }
  return result;
}

/* 库存和缺口都按同一精度四舍五入 */
function roundStockGrams(grams) {
  return Math.round(grams * STOCK_PRECISION) / STOCK_PRECISION;
}

/* 按手机本地日期生成接下来七天的菜单标签 */
function buildMealDays() {
  var days = [];
  var day = new Date();
  for (var index = 0; index < WEEK_LENGTH; index = index + 1) {
    var month = day.getMonth() + 1;
    var date = day.getDate();
    var label = DAY_NAMES[day.getDay()];
    if (index === 0) {
      label = "今天";
    }
    var key = day.getFullYear() + "-" + month + "-" + date;
    days.push({ key: key, label: label, date: month + "/" + date });
    day.setDate(date + 1);
  }
  return days;
}

/* 用户输入与菜谱使用相同的食材编号，未收录的名称也可以单独保存 */
function kitchenIngredientId(name) {
  var clean = name.trim();
  if (unknownFoodNames.has(clean)) {
    return unknownFoodNames.get(clean);
  }
  var knownId = foodForm(clean) || resolveIngredientIdByName(clean, 0);
  if (knownId === "custom_ing_0") {
    knownId = "name_" + clean;
  }
  unknownFoodNames.set(clean, knownId);
  return knownId;
}

/* 来源中的未知编号只在原菜谱内部有效，跨菜谱时使用名称 */
function pantryKey(item) {
  var form = foodForm(item.name);
  if (form) {
    return form;
  }
  if (!item.id || item.id.startsWith("custom_ing_") || item.id.startsWith("ing_")) {
    return kitchenIngredientId(item.name);
  }
  return item.id;
}

/* 将库存按编号整理，避免为每道菜都重新遍历冰箱 */
function indexStock(stock) {
  var byId = Object.create(null);
  for (var index = 0; index < stock.length; index = index + 1) {
    var item = stock[index];
    var id = foodForm(item.name) || item.id;
    byId[id] = roundStockGrams((byId[id] || 0) + item.grams);
  }
  return byId;
}

/* 汇总一份菜谱里重复出现的食材，按原菜谱的基准人数换算 */
function addRecipeNeeds(totals, recipe, servings) {
  for (var index = 0; index < recipe.ingredients.length; index = index + 1) {
    var item = recipe.ingredients[index];
    var key = pantryKey(item);
    if (key === "water") {
      continue;
    }
    if (!totals[key]) {
      totals[key] = { id: key, name: item.name, grams: 0, notes: [] };
    }
    var row = totals[key];
    if (!row.sources) {
      row.sources = [];
    }
    if (!row.sources.includes(recipe.name)) {
      row.sources.push(recipe.name);
    }
    if (Number(item.grams) > 0) {
      var grams = scaleIngredientGrams(item.grams, recipe.baseServings, servings);
      row.grams = row.grams + grams;
    } else {
      var amount = item.amountText || "用量待确认";
      row.notes.push(recipe.name + " · " + amount);
    }
  }
}

/* 需求变化后旧的采购勾选不能沿用 */
function purchaseKey(row) {
  return row.id + "/" + row.missing + "/" + row.notes.join("|");
}

/* 先合并全部菜谱再扣一次库存，未量化的食材单独提示核对 */
function buildShoppingList(meals, stock) {
  var totals = Object.create(null);
  for (var index = 0; index < meals.length; index = index + 1) {
    var meal = meals[index];
    if (meal.recipe && !meal.done) {
      addRecipeNeeds(totals, meal.recipe, meal.servings);
    }
  }
  var result = [];
  var ids = Object.keys(totals);
  for (var position = 0; position < ids.length; position = position + 1) {
    var row = totals[ids[position]];
    var available = stock[row.id] || 0;
    var gap = roundStockGrams(row.grams - available);
    var missing = Math.ceil(gap);
    if (missing <= 0 && row.notes.length === 0) {
      continue;
    }
    row.missing = Math.max(0, missing);
    row.available = available;
    row.checkKey = purchaseKey(row);
    result.push(row);
  }
  return result;
}

/* 库存不足也能显示命中的食材，但只有分量足够才记作备齐 */
function stockMatch(recipe, stock, servings) {
  var needs = Object.create(null);
  addRecipeNeeds(needs, recipe, servings);
  var found = 0;
  var enough = 0;
  var total = 0;
  var coverage = 0;
  for (var key of Object.keys(needs)) {
    if (STAPLE_IDS.includes(key)) {
      continue;
    }
    total = total + 1;
    var grams = stock[key] || 0;
    var need = needs[key];
    if (grams > 0) {
      found = found + 1;
    }
    if (need.notes.length || !need.grams) {
      continue;
    }
    coverage = coverage + Math.min(1, grams / need.grams);
    if (grams >= need.grams) {
      enough = enough + 1;
    }
  }
  return { found: found, total: total, enough: enough, coverage: coverage };
}

/* 尽量每天换一种主料，原始食材表中缺少主料标记时取第一项 */
function mainFoodKey(recipe) {
  for (var index = 0; index < recipe.ingredients.length; index = index + 1) {
    var ingredient = recipe.ingredients[index];
    if (ingredient.isMain && !STAPLE_IDS.includes(ingredient.id)) {
      return pantryKey(ingredient);
    }
  }
  if (recipe.ingredients.length) {
    return pantryKey(recipe.ingredients[0]);
  }
  return recipe.name;
}

/* 规划只在副本上预留食材，实际库存等用户出锅确认后才扣除 */
function reserveIngredients(available, recipe, servings) {
  if (!available) {
    return;
  }
  var needs = Object.create(null);
  addRecipeNeeds(needs, recipe, servings);
  for (var key of Object.keys(needs)) {
    if (available[key]) {
      available[key] = Math.max(0, available[key] - needs[key].grams);
    }
  }
}

/* 根据当天预算和已安排的主料，从可跟做的家常菜中选一道 */
function chooseDinner(entries, names, mainFoods, budget, available, servings) {
  var best = null;
  var bestScore = -Infinity;
  for (var index = 0; index < entries.length; index = index + 1) {
    var entry = entries[index];
    var recipe = entry.recipe;
    if (names.has(recipeBaseTitle(recipe.name)) || !canRecommendRecipe(recipe)) {
      continue;
    }
    if (budget > 0 && (!entry.hasPriceEstimate || entry.estimatedYuan > budget)) {
      continue;
    }
    if (/甜点|饮品|调味|酱料|早餐/.test(recipe.category) || /辅食|宝宝|婴儿/.test(recipe.name)) {
      continue;
    }
    var key = mainFoodKey(recipe);
    var repeats = mainFoods[key] || 0;
    var score = entry.totalScore - repeats * MENU_REPEAT_PENALTY;
    if (available && entry.stockPoints) {
      // 首页用的是整份冰箱库存，补菜单时换成已预留之后的余量
      var remaining = stockMatch(recipe, available, servings);
      score = score - entry.stockPoints + stockPoints(remaining);
    }
    if (!recipe.cookMinutes) {
      score = score - MENU_MISSING_TIME_PENALTY;
    }
    if (score > bestScore) {
      bestScore = score;
      best = recipe;
    }
  }
  return best;
}

/* 只补齐本周空白日期，不改动已选菜品 */
function suggestWeek(entries, days, meals, servings, budget, stock) {
  var available = null;
  if (stock) {
    available = Object.assign(Object.create(null), stock);
  }
  var names = new Set();
  var occupied = new Set();
  var mainFoods = Object.create(null);
  var additions = [];
  for (var index = 0; index < meals.length; index = index + 1) {
    var meal = meals[index];
    names.add(recipeBaseTitle(meal.name));
    occupied.add(meal.date);
    if (meal.recipe) {
      if (!meal.done) {
        reserveIngredients(available, meal.recipe, meal.servings);
      }
      var key = mainFoodKey(meal.recipe);
      mainFoods[key] = (mainFoods[key] || 0) + 1;
    }
  }
  for (var dayIndex = 0; dayIndex < days.length; dayIndex = dayIndex + 1) {
    var dayKey = days[dayIndex].key;
    if (occupied.has(dayKey)) {
      continue;
    }
    var dish = chooseDinner(entries, names, mainFoods, budget, available, servings);
    if (!dish) {
      break;
    }
    reserveIngredients(available, dish, servings);
    names.add(recipeBaseTitle(dish.name));
    var food = mainFoodKey(dish);
    mainFoods[food] = (mainFoods[food] || 0) + 1;
    additions.push({ date: dayKey, recipeId: dish.id, name: dish.name, servings: servings });
  }
  return additions;
}

/* 每天的开饭时间各自保存在本机，清空输入或旧值损坏时恢复常用时间 */
function dinnerForDay(settings, date) {
  var saved = settings[date];
  if (!saved || !DINNER_TIME_PATTERN.test(saved.time)) {
    return { time: DEFAULT_DINNER_TIME, singlePot: false };
  }
  return { time: saved.time, singlePot: saved.singlePot === true };
}

/* 按本地日历计算提醒时刻，让系统处理月末和跨年 */
function mealStartTime(date, minute) {
  if (!validMealDate(date)) {
    return 0;
  }
  var parts = date.split("-");
  var time = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 0, minute);
  return time.getTime();
}

/* 处理跨午夜和提前数天备料的时间，确保分钟始终在当天范围内 */
function kitchenClockLabel(start) {
  var prefix = "";
  var days = Math.floor(start / MINUTES_IN_DAY);
  if (days === -1) {
    prefix = "前一天 ";
  } else if (days < -1) {
    prefix = "提前 " + Math.abs(days) + " 天 ";
  }
  var local = start - days * MINUTES_IN_DAY;
  var hours = Math.floor(local / 60);
  return prefix + String(hours).padStart(2, "0") + ":" + String(local % 60).padStart(2, "0");
}

/* 以希望开饭的当天零点为起点，负数表示前一天。预览和提醒共用同一个起点 */
function dinnerStartMinute(plan, dinnerTime) {
  if (!plan || !DINNER_TIME_PATTERN.test(dinnerTime)) {
    return null;
  }
  var clock = dinnerTime.split(":");
  return Number(clock[0]) * 60 + Number(clock[1]) - Math.ceil(plan.total / 60);
}

/* 勾选、补填耗时和锅灶来自同一份草稿，重启后也按该餐的实际选择核对闹钟 */
function prepareDinner(meals, options, avoided) {
  var selected = [];
  var estimate = false;
  var warning = "";
  var plan = null;
  for (var meal of meals) {
    if (!meal.recipe || meal.done || options.excluded.includes(meal.recipeId)) {
      continue;
    }
    if (!(meal.recipe.cookMinutes > 0)) {
      var duration = options.durations[meal.recipeId];
      var recipe = Object.assign({}, meal.recipe, { cookMinutes: duration });
      meal = Object.assign({}, meal, { recipe: recipe });
    }
    if (!meal.minutes && avoided && avoided.length && hasAvoidedIngredient(meal.recipe, avoided)) {
      warning = "「" + meal.name + "」含忌口食材，请先取消勾选";
    }
    selected.push(meal);
  }
  if (!warning) {
    try {
      plan = buildCookingPlan(selected, options.pots, options.burners);
      if (plan) {
        for (var dish of plan.dishes) {
          if (dish.fallback) {
            estimate = true;
          }
        }
      }
    } catch (error) {
      warning = error.message;
    }
  }
  return { plan: plan, warning: warning, estimate: estimate, selected: selected };
}

/* 按每道菜第一次实际操作的时间提醒，包括洗锅和备料，不把炖煮和煮饭重复相加 */
function buildParallelSchedule(meals, dinnerTime, singlePot, plan) {
  if (!DINNER_TIME_PATTERN.test(dinnerTime)) {
    return [];
  }
  // 兼容只传菜单和单锅开关的旧调用，界面直接传入已经算好的整餐
  if (plan === undefined) {
    var pots = 2;
    if (singlePot) {
      pots = 1;
    }
    var draft = prepareDinner(meals, { pots: pots, burners: pots, excluded: [], durations: {} });
    plan = draft.plan;
    meals = draft.selected;
  }
  var start = dinnerStartMinute(plan, dinnerTime);
  var tasks = [];
  if (start === null) {
    return tasks;
  }
  var seen = new Set();
  for (var row of planRows(plan)) {
    if (seen.has(row.dish)) {
      continue;
    }
    seen.add(row.dish);
    var dish = planOwner(plan, row);
    var meal = meals[dish.mealIndex];
    var minute = start + Math.floor(row.at / 60);
    tasks.push({
      meal: meal, minutes: Math.ceil(meal.recipe.cookMinutes), label: kitchenClockLabel(minute),
      startsAt: mealStartTime(meal.date, minute), firstStep: row.kind
    });
  }
  return tasks;
}
