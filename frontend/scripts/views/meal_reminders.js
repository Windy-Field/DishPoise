/* 开做提醒和步骤计时共用任务列表，日期和菜谱编号用来区分两顿饭 */
function createMealReminderView() {
  /* 从当前时间表里找到对应的提醒，不能用步骤计时代替 */
  function mealReminder(meal) {
    for (var timer of this.timers) {
      if (timer.mealDate === meal.date && timer.recipeId === meal.recipeId) {
        return timer;
      }
    }
    return null;
  }

  /* 不把已经过去的时间顺延到明天，跨日备料按实际开始日期提醒 */
  function toggleMealReminder(task) {
    var meal = task.meal;
    var existing = this.mealReminder(meal);
    if (existing) {
      this.removeTimer(existing);
      return;
    }
    var now = Date.now();
    if (!task.startsAt || task.startsAt <= now) {
      vant.showToast("已到开做时间，可以直接开始");
      return;
    }
    if (this.timers.length >= MAX_ACTIVE_TIMERS) {
      vant.showToast("请先清理已完成的计时");
      return;
    }
    this.rememberDinner();
    var seconds = Math.ceil((task.startsAt - now) / TIMER_TICK_MS);
    var timer = {
      id: nextNotificationId(this.timers),
      recipeId: meal.recipeId, mealDate: meal.date,
      label: "开做 · " + meal.name,
      totalSeconds: seconds, remainingSeconds: seconds,
      endsAt: task.startsAt, status: "running"
    };
    this.timers.push(timer);
    if (!this.saveTimers()) {
      this.timers.pop();
      vant.showToast("未保存提醒，请检查本机空间");
      return;
    }
    // 使用列表里的响应式对象，用户取消时可以中止正在等待权限的通知
    scheduleReminder(this.timers[this.timers.length - 1]);
    if (this.supportsReminders) {
      vant.showToast("已加入灶台计时");
    } else {
      vant.showToast("已设提醒，请保持页面打开");
    }
  }

  /* 人数调整后也从最新菜单取份量，避免按旧份量进入菜谱 */
  function startRemindedMeal(timer) {
    for (var meal of this.timedMeals) {
      if (meal.date === timer.mealDate && meal.recipeId === timer.recipeId && !meal.done) {
        this.timerListOpen = false;
        if (meal.minutes) {
          this.openKitchen("schedule");
          this.selectedDay = meal.date;
          return;
        }
        this.cookMeal(meal);
        return;
      }
    }
    this.removeTimer(timer);
    vant.showToast("这道菜已不在待做菜单中");
  }

  /* 菜单改动和跨日时重算原闹钟，过期安排只撤销，不擅自创建新的系统通知 */
  function reconcileMealReminders() {
    if (this.loadedLibraries < 2) {
      return;
    }
    var dates = new Set();
    for (var timer of this.timers) {
      if (timer.mealDate) {
        dates.add(timer.mealDate);
      }
    }
    if (!dates.size) {
      return;
    }
    var expected = new Map();
    for (var day of this.days) {
      if (!dates.has(day.key)) {
        continue;
      }
      var meals = [];
      for (var meal of this.timedMeals) {
        if (meal.date === day.key) {
          meals.push(meal);
        }
      }
      var settings = dinnerForDay(this.dinnerSettings, day.key);
      var draft = prepareDinner(meals, this.dinnerDraft(day.key), this.userTasteProfile.avoidIngredientIds);
      var tasks = buildParallelSchedule(draft.selected, settings.time, settings.singlePot, draft.plan);
      for (var task of tasks) {
        expected.set(mealDoneKey(day.key, task.meal.recipeId), task.startsAt);
      }
    }
    var removed = false;
    for (var timer of this.timers.slice()) {
      if (!timer.mealDate) {
        continue;
      }
      var key = mealDoneKey(timer.mealDate, timer.recipeId);
      if (expected.get(key) !== timer.endsAt) {
        this.removeTimer(timer);
        removed = true;
      }
    }
    if (removed) {
      vant.showToast("开做安排有变，旧提醒已取消");
    }
  }

  /* 跨过午夜时只刷新日期，用户正在查看的未来日期仍然保留 */
  function refreshMealDates() {
    var days = buildMealDays();
    if (days[0].key !== this.days[0].key) {
      this.days = days;
      if (!this.weekDates.includes(this.selectedDay)) {
        this.selectedDay = days[0].key;
      }
    }
  }

  return {
    watch: {
      currentMinute: refreshMealDates,
      loadedLibraries: reconcileMealReminders,
      timedMeals: reconcileMealReminders,
      dinnerSettings: reconcileMealReminders,
      planDrafts: reconcileMealReminders,
      "userTasteProfile.avoidIngredientIds": { handler: reconcileMealReminders, deep: true }
    },
    methods: {
      mealReminder: mealReminder,
      toggleMealReminder: toggleMealReminder,
      startRemindedMeal: startRemindedMeal
    }
  };
}
