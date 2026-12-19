/* 临时排时和手写采购按用户分别存到本机 */
var LOCAL_TOOLS = {
  storagePrefix: "dishpoise.tools.v1.",
  // 手写采购和临时排时各自允许的条目数，耗时按分钟计，名称按字符计
  maxItems: 200,
  maxMinutes: 1440,
  maxName: 32,
  // 手写清单保留较长的商品名，冰箱用较短的食材名
  stockNameChars: 24
};

/* 厨房里的短期安排只改变这顿饭的排序，不改写长期口味 */
var MEAL_WEIGHTS = {
  // 已安排的菜优先，其他版本和超出剩余预算的菜降低优先级
  scheduled: 24,
  sameDish: 10,
  shopping: 6,
  stocked: 7,
  // 已设置开饭时间时，能准时做好加分，来不及做则扣分
  fitsTime: 9,
  tooLate: 24,
  overBudget: 8
};

/* 同名食材按较大的采购量列一行，避免手写和菜单各买一份 */
function includeHandwritten(rows, items) {
  var combined = [];
  var byId = new Map();
  for (var source of rows) {
    var copy = Object.assign({}, source);
    combined.push(copy);
    byId.set(source.id, copy);
  }
  for (var item of items) {
    var row = byId.get(item.id);
    if (!row) {
      row = { id: item.id, name: item.name, sources: [], notes: [], available: 0, missing: 0 };
      combined.push(row);
      byId.set(item.id, row);
    }
    row.handwritten = item;
    row.missing = Math.max(row.missing, item.grams);
    row.checkKey = purchaseKey(row);
  }
  return combined;
}

/* 用户没有写克重时也能勾掉这一行，但不会凭空增加库存 */
function purchaseChecked(row, checks, scope) {
  if (row.handwritten) {
    return row.handwritten.checkedGrams === row.missing;
  }
  return checks[scope + row.checkKey] === true;
}

/* 通过日期和编号合并临时安排与正式菜单。同一道菜进入菜单后只排一次 */
function combineMealTimes(planned, quick, index, dates) {
  var meals = planned.slice();
  var occupied = new Set();
  for (var meal of planned) {
    occupied.add(mealDoneKey(meal.date, meal.recipeId));
  }
  for (var item of quick) {
    var key = mealDoneKey(item.date, item.recipeId);
    if (!dates.includes(item.date) || occupied.has(key)) {
      continue;
    }
    var dish = index[item.recipeId];
    if (item.minutes) {
      dish = { id: item.recipeId, name: item.name, cookMinutes: item.minutes, ingredients: [] };
    }
    if (dish) {
      meals.push({
        recipe: dish, recipeId: item.recipeId, name: dish.name, nameMarkdown: item.nameMarkdown,
        servings: item.servings, date: item.date, temporary: true, minutes: item.minutes,
        cooker: item.cooker, hands: item.hands, keepWarm: item.keepWarm
      });
    }
  }
  return meals;
}

/* 先预留已安排菜品的用量和预算。只有用户明确设过开饭时间，才按剩余时间筛选推荐 */
function dinnerContext(page, date) {
  var context = {
    arranged: new Set(), names: new Set(), wanted: new Set(), minutes: null,
    stock: Object.assign(Object.create(null), page.stockIndex),
    servings: page.currentServings, budget: page.accountState.dailyBudgetYuan
  };
  var settings = dinnerForDay(page.dinnerSettings, date);
  var clock = settings.time.split(":");
  var finish = mealStartTime(date, Number(clock[0]) * 60 + Number(clock[1]));
  var minutes = Math.floor(finish / MINUTE_MS) - page.currentMinute;
  if (page.dinnerSettings[date] && minutes > 0) {
    context.minutes = minutes;
  }
  for (var item of page.handwritten) {
    context.wanted.add(item.id);
  }
  for (var meal of page.timedMeals) {
    if (!meal.recipe || meal.done || meal.date !== date) {
      continue;
    }
    if (settings.singlePot && context.minutes !== null) {
      context.minutes = context.minutes - (meal.recipe.cookMinutes || 0);
    }
    if (meal.minutes) {
      continue;
    }
    context.arranged.add(meal.recipeId);
    context.names.add(recipeBaseTitle(meal.name));
    reserveIngredients(context.stock, meal.recipe, meal.servings);
    var cost = estimateRecipeCost(meal.recipe, page.marketPrices, meal.servings);
    if (cost.hasPriceEstimate) {
      context.budget = context.budget - cost.estimatedYuan;
    }
  }
  return context;
}

/* 对照当前这顿饭计算加减分，购物意向不能算作冰箱里已经有的食材 */
function adjustForDinner(entry, context) {
  var dish = entry.recipe;
  var result = Object.assign({}, entry);
  var points = 0;
  var reason = "";
  if (context.arranged.has(dish.id)) {
    result.totalScore = entry.totalScore + MEAL_WEIGHTS.scheduled;
    result.kitchenReason = "已排进这顿饭";
    return result;
  }
  if (context.names.has(recipeBaseTitle(dish.name))) {
    points = points - MEAL_WEIGHTS.sameDish;
  }
  if (context.arranged.size && entry.hasPriceEstimate && entry.estimatedYuan > context.budget) {
    points = points - MEAL_WEIGHTS.overBudget;
  }
  var match = entry.stockMatch;
  if (context.arranged.size) {
    match = stockMatch(dish, context.stock, context.servings);
  }
  points = points - entry.stockPoints + stockPoints(match);
  if (match.total && match.total === match.enough) {
    points = points + MEAL_WEIGHTS.stocked;
    reason = "除常备调料外，食材够用";
  }
  for (var key of mainFoodKeys(dish)) {
    if (context.wanted.has(key)) {
      points = points + MEAL_WEIGHTS.shopping;
      reason = "用得上清单里的食材";
      break;
    }
  }
  if (context.minutes !== null && dish.cookMinutes > 0) {
    if (dish.cookMinutes <= context.minutes) {
      points = points + MEAL_WEIGHTS.fitsTime;
      if (!reason) {
        reason = "预计能在开饭前做好";
      }
    } else {
      points = points - MEAL_WEIGHTS.tooLate;
      result.tooLate = true;
      reason = "";
    }
  }
  result.kitchenReason = reason;
  result.totalScore = Math.round(entry.totalScore + points);
  return result;
}

/* 首页用今天的安排，菜单选菜和开饭时间用面板里选中的那一天 */
function rankForDinner(page, date) {
  var base = page.baseRanking;
  if (page.userTasteProfile.personalized === false) {
    return base.entries;
  }
  var context = dinnerContext(page, date);
  var result = [];
  for (var entry of base.entries) {
    if (canRecommendRecipe(entry.recipe)) {
      result.push(adjustForDinner(entry, context));
    } else {
      result.push(Object.assign({}, entry));
    }
  }
  result.sort(compareRankedRecipes);
  markRecommendations(result, base.preferences);
  return result;
}
