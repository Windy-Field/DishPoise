const assert = require("node:assert/strict");

/* 测试复用正式的菜谱编号、时间和步骤，模板过期时能尽早发现 */
function planSample(app) {
  const library = app.RECIPES_DATA.concat(app.RECIPE_CURATED_LIBRARY);
  const meals = [];
  for (const id of ["howtocook_ca670c5a113ea88e", "tomato_egg", "howtocook_c57bcc7e9419062d"]) {
    const recipe = app.findRecipeInList(library, id);
    meals.push({ recipeId: id, recipe: recipe, servings: 2, name: recipe.name });
  }
  meals.push({ name: "米饭", recipeId: "rice", minutes: 38, hands: 3, keepWarm: true, recipe: { cookMinutes: 38 } });
  return meals;
}

/* 独立复核前置、手上操作、同锅换菜和灶眼占用，结束与开始相接是合法的 */
function checkCapacity(app, plan) {
  const rows = app.planRows(plan);
  const byId = new Map();
  const pots = [0, 0];
  const burners = [0, 0];
  var hands = 0;
  var end = 0;
  for (const row of rows) {
    assert.ok(row.until > row.at);
    byId.set(row.id, row);
    if (!app.planPassive(row)) {
      assert.ok(row.at >= hands, row.id + " 抢占人手");
      hands = row.until;
    }
    end = Math.max(end, row.until);
  }
  assert.equal(plan.total, end);
  for (const row of rows) {
    for (const earlier of row.needs) {
      assert.ok(byId.get(earlier).until <= row.at, row.id + " 越过前置步骤");
    }
  }
  for (const dish of plan.dishes) {
    if (dish.cooker) {
      continue;
    }
    const first = app.planPart(dish, "fire") || app.planPart(dish, "finish");
    const finish = app.planPart(dish, "finish");
    const wash = app.planPart(dish, "wash");
    assert.ok(first.at >= burners[dish.stove]);
    if (pots[dish.pot]) {
      assert.ok(wash && wash.at >= pots[dish.pot] && wash.until <= first.at);
    } else {
      assert.equal(wash, null);
    }
    pots[dish.pot] = finish.until;
    burners[dish.stove] = finish.until;
  }
}

/* 按时间推进到确认出锅，不用等待真实的炖煮时间 */
function runPlan(app, plan) {
  var now = 0;
  for (var i = 0; i <= 30; i = i + 1) {
    checkCapacity(app, plan);
    const progress = app.cookingProgress(plan, now);
    if (progress.complete) {
      return plan;
    }
    var next = progress.next;
    for (const timer of progress.timers) {
      if (!next || timer.until < next.until) {
        next = timer;
      }
    }
    assert.ok(next);
    now = Math.max(now, next.until);
    plan = app.changeCookingPlan(plan, next.id, now);
    assert.ok(plan, next.id);
  }
  assert.fail("计划没有收尾");
}

/* 同一份进度分叉成两种延误。加时不能重新启动另一台设备或重复确认已做步骤 */
function verifyDelays(app, meals) {
  var plan = app.buildCookingPlan([meals[0], meals[1], meals[3]], 1, 1);
  assert.equal(plan.total, 83 * 60);
  const tasks = app.planRows(plan);
  assert.equal(tasks.find(isRice).until, 78 * 60);
  assert.equal(app.changeCookingPlan(plan, "d1/finish", 0), null);
  plan.date = "2026-12-19";
  plan.startedAt = 1000;
  assert.ok(app.validCookingPlan(plan));
  const broken = app.clonePlainData(plan);
  broken.dishes[0].rows[0].needs.push("d0/finish");
  assert.equal(app.validCookingPlan(broken), false);
  for (const row of tasks) {
    if (!app.planPassive(row) && row.until <= 64 * 60) {
      plan = app.changeCookingPlan(plan, row.id, row.until);
    }
  }
  assert.equal(app.changeCookingPlan(plan, "d1/prep", 64 * 60), null);
  assert.equal(app.cookingProgress(plan, 65 * 60).current, null);
  const slowMeat = app.changeCookingPlan(plan, "d0/simmer", 65 * 60, 10);
  assert.equal(slowMeat.total, 93 * 60);
  assert.equal(app.planRows(slowMeat).find(isRice).until, 78 * 60);
  assert.equal(app.changeCookingPlan(slowMeat, "d0/simmer", 65 * 60, 5).total, 98 * 60);
  assert.equal(runPlan(app, slowMeat).total, 93 * 60);

  const ready = app.changeCookingPlan(plan, "d0/simmer", 65 * 60);
  const served = app.changeCookingPlan(ready, "d0/finish", 75 * 60);
  const slowRice = app.changeCookingPlan(served, "d2/rice", 75 * 60, 10);
  assert.equal(slowRice.total, 88 * 60);
  assert.equal(app.planPart(slowRice.dishes[1], "finish").at, 82 * 60);
  assert.equal(app.planScore(slowRice)[1], 3 * 60);
  assert.equal(app.cookingProgress(slowRice, 75 * 60).current.kind, "wash");
  assert.equal(runPlan(app, slowRice).total, 88 * 60);
  const frying = app.changeCookingPlan(served, "d1/wash", 77 * 60);
  const later = app.changeCookingPlan(frying, "d2/rice", 78 * 60, 10);
  assert.equal(app.planPart(later.dishes[1], "finish").at, 77 * 60);

  /* 根据设备任务查找米饭，不依赖数组排序 */
  function isRice(row) {
    return row.kind === "rice";
  }
}

/* 重开后复用待确认步骤。重复操作不会触发第二次下厨记录或库存确认 */
function verifyPlanView(app, meal) {
  const view = app.createCookingPlanView();
  const page = view.data();
  const stored = app.buildCookingPlan([meal], 1, 1);
  stored.date = "2026-12-19";
  stored.startedAt = Date.now();
  page.toolsKey = "test.cooking";
  page.dishIndex = { tomato_egg: meal.recipe };
  page.checks = {};
  var records = 0;
  var stock = 0;
  Object.assign(page, view.methods);
  page.recordPlanDish = record;
  page.settleKitchenDish = settle;
  app.writeStoredJson(page.toolsKey + ".cooking.v1", stored);
  view.mounted.call(page);
  page.liveProgress = view.computed.liveProgress.call(page);
  page.actOnPlan(page.liveProgress.current);
  view.mounted.call(page);
  page.liveProgress = view.computed.liveProgress.call(page);
  const finish = page.liveProgress.current;
  assert.equal(finish.kind, "finish");
  page.actOnPlan(finish);
  page.liveProgress = view.computed.liveProgress.call(page);
  page.actOnPlan(finish);
  assert.equal(records, 1);
  assert.equal(stock, 1);
  assert.ok(page.liveProgress.complete);
  page.toolsKey = "test.another";
  view.mounted.call(page);
  assert.equal(page.cookingSession, null);

  /* 只计数，不改动其他用例的下厨记录 */
  function record() {
    records = records + 1;
    return true;
  }

  /* 检查传回的菜谱和人数来自本餐 */
  function settle(date, dish, servings) {
    assert.equal(date, stored.date);
    assert.equal(dish.id, meal.recipeId);
    assert.equal(servings, meal.servings);
    stock = stock + 1;
  }
}

/* 同一份计划从目标时间倒推，分别检查备菜、淘米、跨年和实际开饭时间 */
function verifyDinnerClock(app, meals) {
  var menu = app.clonePlainData([meals[0], meals[1], meals[3]]);
  for (var meal of menu) {
    meal.date = "2027-01-01";
  }
  var tasks = app.buildParallelSchedule(menu, "19:00", true);
  assert.equal(tasks.length, 3);
  assert.equal(tasks[0].label, "17:37");
  assert.equal(tasks[1].label, "18:17");
  assert.equal(tasks[1].meal, menu[2]);
  assert.equal(tasks[2].label, "18:37");
  assert.equal(tasks[2].meal, menu[1]);
  var settings = { pots: 2, burners: 1, excluded: [], durations: {} };
  for (var burners of [1, 2]) {
    settings.burners = burners;
    var draft = app.prepareDinner(menu, settings);
    var schedule = app.buildParallelSchedule(draft.selected, "00:10", false, draft.plan);
    assert.equal(schedule[0].startsAt, new Date(2027, 0, 1, 0, 10).getTime() - draft.plan.total * 1000);
    assert.match(schedule[0].label, /^前一天 /);
  }
  settings.excluded = [menu[0].recipeId];
  menu[1].recipe.cookMinutes = null;
  var missing = app.prepareDinner(menu, settings);
  assert.match(missing.warning, /耗时/);
  assert.equal(app.buildParallelSchedule(missing.selected, "19:00", false, missing.plan).length, 0);
  settings.durations[menu[1].recipeId] = 11;
  var selected = app.prepareDinner(menu, settings);
  assert.equal(selected.selected.length, 2);
  assert.equal(selected.plan.total, 38 * 60);
  assert.equal(menu[1].recipe.cookMinutes, null);
  assert.equal(app.dinnerStartMinute(selected.plan, "25:10"), null);
  var page = app.createCookingPlanView().methods;
  assert.equal(page.expectedDinner({ startedAt: new Date(2026, 11, 31, 23, 30).getTime(), total: 38 * 60 }), "1月1日 00:08");
}

/* 复现炖肉中途挪走淘米空档的旧问题，并验证两道快炒都能靠近开饭 */
function verifyStablePlan(app, meals) {
  var broccoli = app.findRecipeInList(app.RECIPES_DATA, "garlic_broccoli");
  var side = { recipeId: broccoli.id, recipe: broccoli, name: broccoli.name, servings: 2 };
  var dinner = app.buildCookingPlan([meals[1], side, meals[0], meals[3]], 1, 1);
  assert.equal(dinner.total, 93 * 60);
  var cooked = runPlan(app, dinner);
  assert.equal(cooked.total, dinner.total);
  assert.equal(app.planPart(cooked.dishes[3], "load").at, app.planPart(dinner.dishes[3], "load").at);
  // 切菜晚三秒也能照常淘米，不应跳到下一段大空档
  var late = dinner;
  for (var row of app.planRows(dinner)) {
    if (row.kind === "prep" && row.until === 50 * 60) {
      late = app.changeCookingPlan(late, row.id, row.until + 3);
      break;
    }
    if (!app.planPassive(row)) {
      late = app.changeCookingPlan(late, row.id, row.until);
    }
  }
  assert.equal(late.total, dinner.total);
  assert.equal(app.planPart(late.dishes[3], "load").at, 50 * 60 + 3);
  checkCapacity(app, late);
  var quick = app.buildCookingPlan([meals[1], side, meals[3]], 1, 1);
  assert.equal(quick.total, 38 * 60);
  assert.ok(app.planPart(quick.dishes[0], "finish").until >= 25 * 60);
  assert.equal(runPlan(app, quick).total, quick.total);
}

/* 用正式菜谱逐步推进所有两菜、三菜组合，检查按时确认不应导致排程漂移 */
function verifyPlanCombinations(app, rice) {
  const library = app.RECIPES_DATA.concat(app.RECIPE_CURATED_LIBRARY, app.RECIPE_SEARCH_POOL);
  const hot = [];
  const ids = Object.keys(app.PLAN_STIR_FRIES).concat(Object.keys(app.PLAN_BRAISES));
  for (const id of ids) {
    const recipe = app.findRecipeInList(library, id);
    const meal = { recipeId: id, recipe: recipe, name: recipe.name, servings: 2 };
    assert.equal(app.planDish(meal, 0).fallback, false, "步骤模板失效 " + id);
    hot.push(meal);
  }
  const plain = Object.assign({}, rice, { keepWarm: false });
  var count = 0;
  for (var i = 0; i < hot.length; i = i + 1) {
    for (var j = i + 1; j < hot.length; j = j + 1) {
      checkMenu([hot[i], hot[j]]);
      for (var k = j + 1; k < hot.length; k = k + 1) {
        checkMenu([hot[i], hot[j], hot[k]]);
      }
    }
  }
  console.log("按时完成的多菜排程检查", count, "组");

  /* 分别试不煮饭、普通电饭煲和自动保温，锅数和灶眼独立约束 */
  function checkMenu(menu) {
    for (const meals of [menu, menu.concat(plain), menu.concat(rice)]) {
      for (const stove of [[1, 1], [2, 1], [2, 2]]) {
        const plan = app.buildCookingPlan(meals, stove[0], stove[1]);
        const finish = runPlan(app, plan);
        assert.equal(finish.total, plan.total);
        count = count + 1;
      }
    }
  }
}

/* 单双锅、单双灶和缺失时长都在离线环境验证 */
function verifyCookingPlan(app) {
  const meals = planSample(app);
  const original = JSON.stringify(meals);
  verifyDelays(app, meals);
  verifyDinnerClock(app, meals);
  verifyStablePlan(app, meals);
  verifyPlanCombinations(app, meals[3]);
  verifyPlanView(app, meals[1]);
  for (const pots of [1, 2]) {
    for (const burners of [1, 2]) {
      runPlan(app, app.buildCookingPlan(meals, pots, burners));
    }
  }
  assert.equal(JSON.stringify(meals), original);
  assert.equal(app.buildCookingPlan([{ done: true }], 1, 1), null);
  const manual = { recipeId: "extra", name: "自备菜", recipe: { cookMinutes: 12 } };
  assert.equal(app.buildCookingPlan([manual], 1, 1).dishes[0].fallback, true);
  assert.throws(tooMany, /最多/);
  assert.throws(noTime, /耗时/);

  /* 限制排列规模，不能静默跳过多选的菜 */
  function tooMany() {
    app.buildCookingPlan(meals.concat(manual), 1, 1);
  }

  /* 缺失耗时不能当成已经完成 */
  function noTime() {
    app.buildCookingPlan([{ name: "未知", recipe: {} }], 1, 1);
  }
}

module.exports = verifyCookingPlan;
