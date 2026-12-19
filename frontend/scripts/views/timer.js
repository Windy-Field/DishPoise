/* 计时和全屏跟做共用烹饪页的当前步骤 */
function createTimerView() {
  var interval = null;
  var wakeLock = null;

  /* 应用重开后保留未完成、已暂停和到点的任务 */
  function createTimerState() {
    return {
      timers: restoreTimers(),
      currentMinute: Math.floor(Date.now() / MINUTE_MS),
      focusCooking: false,
      focusContentVisible: false,
      timerListOpen: false,
      supportsReminders: Boolean(notificationPlugin()),
      checkingReminders: false,
      reminderMessage: ""
    };
  }

  /* 阅读当前步骤时可以在专注模式和完整菜谱间切换 */
  function setCookingFocus(enabled) {
    this.focusCooking = enabled;
  }

  /* 打开所有灶台任务，包括暂停和已经到点的任务 */
  function showTimers() {
    this.refreshTimers();
    this.reminderMessage = "";
    this.timerListOpen = true;
    this.refreshReminderState();
  }

  /* 打开计时面板或回到前台时只读取当前授权，不在用户点按钮前弹出设置页 */
  async function refreshReminderState() {
    if (!this.supportsReminders || this.checkingReminders || !this.timerListOpen || document.hidden) {
      return;
    }
    try {
      var enabled = await allowNotifications("timer", false);
      if (!enabled) {
        this.reminderMessage = "尚未允许计时通知，当前仅在前台提醒";
        return;
      }
      var exact = await allowExactTimer(notificationPlugin(), false);
      this.reminderMessage = "已允许普通通知，锁屏后提醒可能延后";
      if (exact) {
        this.reminderMessage = "已允许计时通知和准时提醒";
      }
    } catch (error) {
      this.reminderMessage = "暂时无法读取系统通知设置";
    }
  }

  /* 从计时面板重新授权后，为仍在运行的任务补上锁屏提醒 */
  async function enableTimerReminders() {
    if (this.checkingReminders) {
      return;
    }
    this.checkingReminders = true;
    this.reminderMessage = "";
    try {
      var access = await timerAccess(true);
      this.refreshTimers();
      if (!access.enabled) {
        this.reminderMessage = "仅在前台计时，仍可随时开启通知";
        return;
      }
      for (var timer of this.timers) {
        if (timer.status === "running") {
          var scheduled = await scheduleReminder(timer, access);
          if (scheduled === false) {
            this.reminderMessage = "部分提醒未能设置，请保持烹饪页在前台";
            return;
          }
        }
      }
      this.reminderMessage = "已开启普通通知，锁屏后提醒可能延后";
      if (access.exact) {
        this.reminderMessage = "已开启通知和准时提醒";
      }
    } catch (error) {
      this.reminderMessage = "请在手机设置中检查饭事有谱的通知开关";
    } finally {
      this.checkingReminders = false;
    }
  }

  /* 用空状态表示尚未开始的步骤 */
  function timerSnapshot() {
    var found = findStepTimer(this.timers, this.activeRecipeId, this.currentStepIndex);
    return found || { status: "idle" };
  }

  /* 找出最近到点的一项，跨页面提示可快速返回 */
  function nextTimer() {
    var first = null;
    for (var index = 0; index < this.timers.length; index = index + 1) {
      var timer = this.timers[index];
      if (timer.status === "running" && (!first || timer.endsAt < first.endsAt)) {
        first = timer;
      }
    }
    return first;
  }

  /* 在底栏提示正在计时的任务 */
  function computeIsAnyTimerRunning() {
    return Boolean(this.nextTimer);
  }

  /* 当前在其他页面时也保留倒计时入口 */
  function computeShowFloatingTimerBar() {
    return this.isAnyTimerRunning && this.activeTab !== "cook";
  }

  /*
   * 格式化全局倒计时剩余时间
   */
  function computeFormattedRemainingTime() {
    if (!this.nextTimer) {
      return "";
    }
    return formatClockSeconds(this.nextTimer.remainingSeconds);
  }

  /*
   * 获取跨页计时提示条标题
   */
  function computeTimerDisplayLabel() {
    if (!this.nextTimer) {
      return "";
    }
    return this.nextTimer.label;
  }

  /* 同一时刻可以有多个任务，只显示当前步骤的进度 */
  function computeCurrentStepTimerStatus() {
    return this.timerSnapshot.status;
  }

  /* 当前步骤正在计时时允许提前完成 */
  function computeIsCurrentStepTimerRunning() {
    return this.currentStepTimerStatus === "running";
  }

  /* 当前步骤已经计时结束时允许进入下一步 */
  function computeIsCurrentStepTimerFinished() {
    return this.currentStepTimerStatus === "finished";
  }

  /*
   * 计算当前步骤倒计时环进度百分比（0-100）
   */
  function computeCookStepRingPercent() {
    if (!this.activeStep || this.activeStep.timerSeconds <= 0) {
      return 0;
    }
    if (this.currentStepTimerStatus === "paused" || this.isCurrentStepTimerRunning) {
      var elapsed = this.timerSnapshot.totalSeconds - this.timerSnapshot.remainingSeconds;
      return Math.round((elapsed / this.timerSnapshot.totalSeconds) * 100);
    }
    if (this.isCurrentStepTimerFinished) {
      return 100;
    }
    return 0;
  }

  /*
   * 计算倒计时环中心的分秒文本
   */
  function computeActiveStepClockText() {
    if (!this.activeStep) {
      return "00:00";
    }
    if (this.currentStepTimerStatus !== "idle") {
      return formatClockSeconds(this.timerSnapshot.remainingSeconds);
    }
    return formatClockSeconds(this.activeStep.timerSeconds);
  }

  /*
   * 计算计时区主标题
   */
  function computeActiveStepTimerStatusTitle() {
    if (this.isCurrentStepTimerRunning) {
      return "计时中";
    }
    if (this.isCurrentStepTimerFinished) {
      return "时间到";
    }
    if (this.currentStepTimerStatus === "paused") {
      return "计时已暂停";
    }
    return "待计时";
  }

  /*
   * 计算当前步骤主按钮文案
   */
  function computePrimaryStepButtonText() {
    if (!this.activeRecipe || !this.activeStep) {
      return "下一步";
    }
    var isLast = this.currentStepIndex >= this.activeRecipe.steps.length - 1;
    if (this.currentStepTimerStatus === "paused") {
      return "继续计时";
    }
    if (this.activeStep.timerSeconds > 0 && !this.isCurrentStepTimerRunning && !this.isCurrentStepTimerFinished) {
      if (this.activeStep.confirmLabel) {
        return this.activeStep.confirmLabel;
      }
      return "开始计时 · " + formatClockSeconds(this.activeStep.timerSeconds);
    }
    if (this.isCurrentStepTimerRunning) {
      if (isLast) {
        return "提前出锅 · 记一笔";
      }
      return "提前完成 · 进入下一步";
    }
    if (isLast) {
      return "完成出锅 · 记一笔";
    }
    return "完成本步 · 下一步";
  }

  /*
   * 根据是否当前步骤返回 Vant 按钮类型
   * 参数 stepIndex 为步骤下标
   * 返回按钮类型字符串
   */
  function methodGetStepButtonType(stepIndex) {
    if (stepIndex === this.currentStepIndex) {
      return "primary";
    }
    return "default";
  }

  /*
   * 跳转到指定烹饪步骤
   * 参数 stepIndex 为目标下标
   */
  function methodJumpToStep(stepIndex) {
    this.currentStepIndex = stepIndex;
  }

  /*
   * 返回上一个烹饪步骤
   */
  function methodPrevStep() {
    if (this.currentStepIndex > 0) {
      this.currentStepIndex = this.currentStepIndex - 1;
    }
  }

  /* 保存操作后的快照，每秒更新界面时无需重复写入 */
  function saveTimers() {
    return writeStoredJson(KITCHEN_KEYS.timers, this.timers);
  }

  /* 逐个检查结束时间，多个任务到点时通过列表查看 */
  function refreshTimers() {
    var now = Date.now();
    this.currentMinute = Math.floor(now / MINUTE_MS);
    if (this.cookingSession) {
      this.tickCookingPlan(now);
    }
    for (var index = 0; index < this.timers.length; index = index + 1) {
      var timer = this.timers[index];
      if (advanceTimer(timer, now)) {
        this.saveTimers();
        if (!document.hidden) {
          playTimerFinishChime();
          vant.showToast(timer.label + " 时间到");
        }
      }
    }
  }

  /* 暂停时记住剩余秒数，继续时从当前时刻重新计算 */
  function togglePause(timer) {
    this.refreshTimers();
    if (timer.status === "running") {
      timer.status = "paused";
      cancelReminder(timer);
    } else if (timer.status === "paused") {
      timer.status = "running";
      timer.endsAt = Date.now() + timer.remainingSeconds * TIMER_TICK_MS;
      scheduleReminder(timer);
    }
    this.saveTimers();
  }

  /* 移除所选任务，不影响其他锅的计时 */
  function removeTimer(timer) {
    var index = this.timers.indexOf(timer);
    if (index >= 0) {
      timer.status = "removed";
      cancelReminder(timer);
      this.timers.splice(index, 1);
      this.saveTimers();
    }
  }

  /* 根据步骤状态决定启动、继续、进入下一步或完成做菜 */
  function methodPrimaryStepAction() {
    if (!this.activeStep) {
      return;
    }
    if (this.currentStepTimerStatus === "paused") {
      this.togglePause(this.timerSnapshot);
      return;
    }
    if (this.activeStep.timerSeconds > 0 && this.currentStepTimerStatus === "idle") {
      if (this.timers.length >= MAX_ACTIVE_TIMERS) {
        this.timerListOpen = true;
        vant.showToast("请先清理已完成的计时");
        return;
      }
      var task = createStepTimer(this.activeRecipe, this.currentStepIndex, this.timers);
      task.cookingDate = this.cookingDate;
      task.servings = this.currentServings;
      this.timers.push(task);
      if (!this.saveTimers()) {
        this.timers.pop();
        vant.showToast("计时未启动，请检查本机空间");
        return;
      }
      scheduleReminder(task);
      return;
    }
    if (this.isCurrentStepTimerRunning) {
      var pending = this.timerSnapshot;
      var page = this;
      var action = "提前进入下一步";
      if (this.currentStepIndex === this.activeRecipe.steps.length - 1) {
        action = "提前出锅并记录";
      }
      confirmChange("计时还没结束", "还剩 " + this.activeStepClockText + "，确定要" + action + "吗？", action, proceed);
      /* 等待确认时用户可能已切换步骤，不能清除其他锅的计时 */
      function proceed() {
        if (page.timerSnapshot === pending && page.activeTab === "cook") {
          completeStep.call(page);
        }
      }
      return;
    }
    completeStep.call(this);
  }

  /* 仅在本步确实结束后移除对应计时 */
  function completeStep() {
    this.removeTimer(this.timerSnapshot);
    if (this.currentStepIndex < this.activeRecipe.steps.length - 1) {
      this.currentStepIndex = this.currentStepIndex + 1;
      return;
    }
    this.focusCooking = false;
    if (this.activeTab === "cook") {
      this.showMealJournal();
      this.finishMeal();
    }
  }

  /* 回到对应菜谱和步骤，已删除的菜谱只允许清理任务 */
  function jumpTimer(timer) {
    if (!timer || (!timer.mealDate && !this.dishIndex[timer.recipeId])) {
      vant.showToast("菜谱未加载或已移除");
      return;
    }
    if (timer.mealDate) {
      this.startRemindedMeal(timer);
      return;
    }
    this.timerListOpen = false;
    this.handleOpenRecipe(timer.recipeId, timer.cookingDate);
    this.currentServings = timer.servings || this.accountState.defaultServings;
    this.currentStepIndex = timer.stepIndex;
  }

  /* 只在分钟变化时重新计算顶栏，跨过午夜时一起更新日期 */
  function navigationClock() {
    var now = new Date(this.currentMinute * MINUTE_MS);
    var month = String(now.getMonth() + 1).padStart(2, "0");
    var day = String(now.getDate()).padStart(2, "0");
    var date = month + "/" + day;
    var time = formatLocalTime(now);
    return { date: date, time: time, timestamp: now.toISOString(), label: date + " " + time };
  }

  /* 进入专注模式时尝试保持屏幕点亮，退出时释放 */
  async function updateWakeLock() {
    if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
    if (this.focusCooking && navigator.wakeLock && !document.hidden) {
      try {
        wakeLock = await navigator.wakeLock.request("screen");
      } catch (error) {
        vant.showToast("屏幕常亮不可用");
      }
    }
  }

  /* Android 回到前台时立即校时并重新申请常亮 */
  function resumeCooking() {
    this.refreshTimers();
    this.updateWakeLock();
    this.refreshReminderState();
  }

  /* 页面只需要一个定时回调来更新所有任务 */
  function startClock() {
    interval = window.setInterval(this.refreshTimers, TIMER_TICK_MS);
    document.addEventListener("visibilitychange", this.resumeCooking);
  }

  /* 保留系统提醒和保存的任务，只清理当前页面的监听 */
  function stopClock() {
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", this.resumeCooking);
    if (wakeLock) {
      wakeLock.release();
    }
  }

  return {
    data: createTimerState,
    mounted: startClock,
    beforeUnmount: stopClock,
    watch: { focusCooking: updateWakeLock },
    computed: {
      navigationClock: navigationClock,
      timerSnapshot: timerSnapshot,
      nextTimer: nextTimer,
      isAnyTimerRunning: computeIsAnyTimerRunning,
      showFloatingTimerBar: computeShowFloatingTimerBar,
      formattedRemainingTime: computeFormattedRemainingTime,
      timerDisplayLabel: computeTimerDisplayLabel,
      isCurrentStepTimerRunning: computeIsCurrentStepTimerRunning,
      isCurrentStepTimerFinished: computeIsCurrentStepTimerFinished,
      cookStepRingPercent: computeCookStepRingPercent,
      activeStepClockText: computeActiveStepClockText,
      activeStepTimerStatusTitle: computeActiveStepTimerStatusTitle,
      primaryStepButtonText: computePrimaryStepButtonText,
      currentStepTimerStatus: computeCurrentStepTimerStatus
    },
    methods: {
      getStepButtonType: methodGetStepButtonType,
      handleJumpToStep: methodJumpToStep,
      handlePrevStep: methodPrevStep,
      handlePrimaryStepAction: methodPrimaryStepAction,
      showTimers: showTimers,
      refreshReminderState: refreshReminderState,
      enableTimerReminders: enableTimerReminders,
      setCookingFocus: setCookingFocus,
      saveTimers: saveTimers,
      togglePause: togglePause,
      removeTimer: removeTimer,
      jumpTimer: jumpTimer,
      formatClock: formatClockSeconds,
      refreshTimers: refreshTimers,
      resumeCooking: resumeCooking,
      updateWakeLock: updateWakeLock
    }
  };
}
