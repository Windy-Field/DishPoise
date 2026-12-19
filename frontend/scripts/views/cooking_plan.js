/* 从当天待做菜单预览整餐。开做时冻结菜品和份数，重排只改动这次烹饪的副本 */
function createCookingPlanView() {
  /* 厨房配置按本机账号保存，默认一人一锅，不默认设备可以保温 */
  function planSettings() {
    return { pots: 1, burners: 1, name: "米饭", hands: 3, machine: 35, keepWarm: false };
  }

  /* 预览、运行中的快照和旧版开做提醒共用选菜入口 */
  function planData() {
    return {
      cookingSession: null, planElapsed: 0, planOptions: planSettings(), excludedMeals: [],
      planDurations: {}, showPlanSettings: false, showDinnerAlarms: false
    };
  }

  /* 从主页重新进入时优先显示操作步骤 */
  function resetDinnerAlarms() {
    this.showDinnerAlarms = false;
  }

  /* 切换日期不清空正在炖煮的菜 */
  function resetPlanSelection() {
    this.excludedMeals = [];
    this.planDurations = {};
    this.showPlanSettings = false;
    this.showDinnerAlarms = false;
  }

  /* 恢复绝对起点，离开页面或杀进程期间的时间也算进去 */
  function restoreCookingPlan() {
    resetPlanSelection.call(this);
    var saved = readStoredJson(this.toolsKey + ".cooking.v1");
    var settings = readStoredJson(this.toolsKey + ".stove.v1");
    this.planOptions = planSettings();
    if (settings && [1, 2].includes(settings.pots) && [1, 2].includes(settings.burners)) {
      this.planOptions = settings;
    }
    this.cookingSession = null;
    if (validCookingPlan(saved)) {
      this.cookingSession = saved;
      this.tickCookingPlan(Date.now());
    }
  }

  /* 保存成功才更新页面，同一账号同时只保留一餐 */
  function saveSession(page, value) {
    if (!writeStoredJson(page.toolsKey + ".cooking.v1", value)) {
      vant.showToast("计划未保存，请检查本机空间");
      return false;
    }
    page.cookingSession = value;
    return true;
  }

  /* 仅在有活动计划时跟随已有的灶台时钟 */
  function tickCookingPlan(now) {
    if (this.cookingSession) {
      this.planElapsed = Math.max(0, Math.floor((now - this.cookingSession.startedAt) / TIMER_TICK_MS));
    }
  }

  /* 菜单和临时任务已按编号去重，已出锅的菜不再进入计划 */
  function planChoices() {
    var choices = [];
    for (var meal of this.timedDay) {
      if (!meal.done && meal.recipe) {
        choices.push(meal);
      }
    }
    return choices;
  }

  /* 临时主食沿用已有的增删、账号隔离和跨日清理 */
  function addPlanRice() {
    var options = this.planOptions;
    for (var meal of this.planChoices) {
      if (isRiceTask(meal) && !this.excludedMeals.includes(meal.recipeId)) {
        vant.showToast("这顿饭已经安排了电饭煲主食");
        return;
      }
    }
    if (!Number.isInteger(options.hands) || options.hands < 1 || !Number.isInteger(options.machine) ||
        options.machine < 1 || options.hands + options.machine > LOCAL_TOOLS.maxMinutes) {
      this.showPlanSettings = true;
      vant.showToast("请核对电饭煲设置，两项都要填正整数分钟");
      return;
    }
    this.addQuickTask(null, options);
  }

  /* 只改变这次要做的菜，七天菜单和采购量不变 */
  function togglePlanChoice(id) {
    var index = this.excludedMeals.indexOf(id);
    if (index < 0) {
      this.excludedMeals.push(id);
    } else {
      this.excludedMeals.splice(index, 1);
    }
  }

  /* 未知耗时由用户补填，不能用零分钟代替 */
  function planPreview() {
    var selected = [];
    var estimate = false;
    var warning = "";
    var plan = null;
    if (this.cookingSession || this.kitchenTab !== "schedule") {
      return {};
    }
    for (var meal of this.planChoices) {
      if (this.excludedMeals.includes(meal.recipeId)) {
        continue;
      }
      if (!(meal.recipe.cookMinutes > 0)) {
        var duration = this.planDurations[meal.recipeId];
        var recipe = Object.assign({}, meal.recipe, { cookMinutes: duration });
        meal = Object.assign({}, meal, { recipe: recipe });
      }
      if (!meal.minutes && hasAvoidedIngredient(meal.recipe, this.userTasteProfile.avoidIngredientIds)) {
        warning = "「" + meal.name + "」含忌口食材，请先取消勾选";
        break;
      }
      selected.push(meal);
    }
    if (!warning) {
      try {
        plan = buildCookingPlan(selected, this.planOptions.pots, this.planOptions.burners);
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

  /* 在其他日期也能回到进行中的一餐，跨午夜则直接显示旧计划 */
  function viewingSession() {
    var plan = this.cookingSession;
    return Boolean(plan && (plan.date === this.selectedDay || !this.weekDates.includes(plan.date)));
  }

  /* 总耗时和操作来自同一份排程，不在界面展示时刻表 */
  function displayedPlan() {
    if (this.viewingSession) {
      return this.cookingSession;
    }
    return this.planPreview.plan;
  }

  /* 前台提示即使在查看菜谱时也继续更新 */
  function liveProgress() {
    if (this.cookingSession) {
      return cookingProgress(this.cookingSession, this.planElapsed);
    }
    return null;
  }

  /* 只把正在做和已经完成的步骤标出来，预览不自动开做 */
  function planOutline() {
    if (this.displayedPlan) {
      return planRows(this.displayedPlan);
    }
    return [];
  }

  /* 共用一个时钟，重排后没有遗留的定时回调。每次到点只提示一次 */
  function planSignals() {
    var signals = [];
    var progress = this.liveProgress;
    if (progress) {
      for (var timer of progress.timers) {
        if (timer.until <= this.planElapsed) {
          signals.push(timer.id);
        }
      }
      if (progress.current) {
        signals.push(progress.current.id);
      }
    }
    return signals.join(",");
  }

  /* 从后台回来时只报告现在仍待处理的动作，不补发历史步骤 */
  function announcePlan(value, previous) {
    if (!value || document.hidden) {
      return;
    }
    var old = (previous || "").split(",");
    var messages = [];
    for (var row of this.liveProgress.rows) {
      if (value.split(",").includes(row.id) && !old.includes(row.id)) {
        var label = row.label;
        if (row.running) {
          label = "到点了，请查看";
        }
        messages.push(planOwner(this.cookingSession, row).name + " · " + label);
      }
    }
    if (messages.length) {
      playTimerFinishChime();
      vant.showToast(messages.join("\n"));
    }
  }

  /* 只撤下参与这顿饭的旧开做提醒，保留所有单菜计时 */
  function startCookingPlan() {
    var draft = this.planPreview;
    if (!draft.plan || this.cookingSession) {
      return;
    }
    var plan = clonePlainData(draft.plan);
    plan.date = this.selectedDay;
    plan.startedAt = Date.now();
    if (!validCookingPlan(plan) || !saveSession(this, plan)) {
      return;
    }
    this.planElapsed = 0;
    this.showPlanSettings = false;
    this.choosingDuration = false;
    this.choosingMeal = false;
    for (var meal of draft.selected) {
      var alarm = this.mealReminder(meal);
      if (alarm) {
        this.removeTimer(alarm);
      }
    }
    writeStoredJson(this.toolsKey + ".stove.v1", this.planOptions);
  }

  /* 先持久化新进度以拦住重复点击。记录失败时还原上一步，允许重试 */
  function applyPlanChange(page, source, row, updated) {
    if (page.cookingSession !== source || !updated) {
      return;
    }
    var dish = planOwner(source, row);
    var finished = planPart(planOwner(updated, row), row.kind).done;
    var finalStep = finished && (row.kind === "finish" || row.kind === "rice");
    var recipe = page.dishIndex[dish.recipeId];
    if (finalStep && !dish.manual && !recipe) {
      vant.showToast("未找到这道菜，请检查菜谱是否已加载");
      return;
    }
    if (!saveSession(page, updated) || !finalStep) {
      return;
    }
    if (dish.manual) {
      page.removeQuickTask(source.date, dish.recipeId);
    } else if (!page.checks[mealDoneKey(source.date, dish.recipeId)] && !dish.recorded) {
      if (!page.recordPlanDish(recipe)) {
        saveSession(page, source);
        return;
      }
      page.settleKitchenDish(source.date, recipe, dish.servings);
    }
  }

  /* 计时提前结束或加时要二次确认。弹窗期间已切账号或换步骤时放弃这次操作 */
  function actOnPlan(row, extra) {
    var page = this;
    var source = page.cookingSession;
    if (!source || !page.liveProgress.rows.includes(row)) {
      return;
    }
    page.tickCookingPlan(Date.now());
    var now = page.planElapsed;
    var result = changeCookingPlan(source, row.id, now, extra);
    if (!result) {
      return;
    }
    if (extra) {
      var message = planOwner(source, row).name + "再等 " + extra + " 分钟，整餐约需 " +
        Math.ceil(result.total / 60) + " 分钟。";
      for (var dish of result.dishes) {
        var finish = planPart(dish, "finish");
        if (finish && !finish.done && finish.at > planPart(planOwner(source, finish), "finish").at) {
          message = message + "\n" + dish.name + "的「" + finish.label + "」顺延。";
        }
      }
      confirmChange("调整烹饪计划", message, "确认调整", commit);
    } else if (row.running && now < row.until) {
      confirmChange("计时还没结束", "请确认「" + planOwner(source, row).name + "」已经达到这一步的要求。", "确认完成", commit);
    } else {
      applyPlanChange(page, source, row, result);
    }

    /* 用用户确认时的实际进度计算后续安排 */
    function commit() {
      if (page.cookingSession === source) {
        page.tickCookingPlan(Date.now());
        applyPlanChange(page, source, row, changeCookingPlan(source, row.id, page.planElapsed, extra));
      }
    }
  }

  /* 单菜页已出锅时也核销计划中的同一道菜，避免返回计划后重复记账 */
  function syncPlanFinish(date, recipeId) {
    var source = this.cookingSession;
    if (!source || source.date !== date) {
      return;
    }
    this.tickCookingPlan(Date.now());
    var updated = clonePlainData(source);
    for (var dish of updated.dishes) {
      if (dish.recipeId === recipeId && !dish.manual && !planPart(dish, "finish").done) {
        dish.recorded = true;
        for (var row of dish.rows) {
          if (!row.done) {
            row.at = this.planElapsed;
            row.until = this.planElapsed;
            row.done = true;
            row.running = false;
          }
        }
        var held = cookingProgress(updated, this.planElapsed).current;
        saveSession(this, placePlan(updated, this.planElapsed, held));
        return;
      }
    }
  }

  /* 暂停只停下一步安排，锅和电饭煲仍按真实经过的时间提醒 */
  function pausePlan() {
    var plan = clonePlainData(this.cookingSession);
    plan.paused = !plan.paused;
    if (!plan.paused) {
      this.tickCookingPlan(Date.now());
      placePlan(plan, this.planElapsed, null);
    }
    saveSession(this, plan);
  }

  /* 结束计划不撤销既有下厨记录，也不移除其他菜谱的计时 */
  function closeCookingPlan() {
    var page = this;
    var source = this.cookingSession;
    if (this.liveProgress.complete) {
      clear();
    } else {
      confirmChange("结束这次计划？", "计划里的看锅和煮饭提醒会停止。已出锅的记录会保留。", "结束计划", clear);
    }

    /* 只清理打开确认框时的那一餐 */
    function clear() {
      if (page.cookingSession === source && saveSession(page, null)) {
        resetPlanSelection.call(page);
      }
    }
  }

  return {
    data: planData, mounted: restoreCookingPlan,
    watch: {
      toolsKey: restoreCookingPlan, selectedDay: resetPlanSelection, planSignals: announcePlan,
      kitchenOpen: resetDinnerAlarms, kitchenTab: resetDinnerAlarms
    },
    computed: {
      planChoices: planChoices, planPreview: planPreview, viewingSession: viewingSession, displayedPlan: displayedPlan,
      liveProgress: liveProgress, planOutline: planOutline, planSignals: planSignals
    },
    methods: {
      planOwner: planOwner, tickCookingPlan: tickCookingPlan, togglePlanChoice: togglePlanChoice,
      addPlanRice: addPlanRice, startCookingPlan: startCookingPlan, actOnPlan: actOnPlan,
      pausePlan: pausePlan, closeCookingPlan: closeCookingPlan, syncPlanFinish: syncPlanFinish
    }
  };
}
