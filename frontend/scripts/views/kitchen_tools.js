/* 购物清单和开饭时间都能从空白开始，用户选择加入菜单时才写正式计划 */
function createKitchenToolsView() {
  /* 表单草稿与已保存内容分开，关闭面板不提交输入 */
  function toolsState() {
    return {
      toolLimits: LOCAL_TOOLS, stockLimit: STOCK_GRAMS_LIMIT, stockStep: 1 / STOCK_PRECISION,
      handwritten: [], quickMeals: [], receipts: [], purchaseName: "", purchaseGrams: "", editingPurchase: "",
      quickName: "", quickMinutes: "", choosingDuration: false, shoppingOnly: false
    };
  }

  /* 按账号生成存储键，访客与登录用户各用自己的清单 */
  function toolsKey() {
    var key = LOCAL_TOOLS.storagePrefix;
    if (this.accountState.isLoggedIn) {
      return key + "user." + this.accountState.username;
    }
    return key + "guest";
  }

  /* 每次切换账号都清掉输入框，历史排时只保留今天之后仍用得上的部分 */
  function loadTools() {
    var saved = readStoredJson(this.toolsKey) || {};
    this.receiptOpen = false;
    this.receiptRows = [];
    this.beforeReceive = null;
    this.receipts = [];
    if (Array.isArray(saved.receipts)) {
      for (var row of saved.receipts.slice(0, RECEIPT_LIMIT)) {
        if (row && validKitchenText(row.name) && validKitchenText(row.date) && typeof row.pack === "string" &&
            Number.isFinite(row.actualGrams) && row.actualGrams > 0 && row.actualGrams <= STOCK_GRAMS_LIMIT &&
            (row.paidFen === null || Number.isSafeInteger(row.paidFen) && row.paidFen >= 0)) {
          this.receipts.push(row);
        }
      }
    }
    this.handwritten = [];
    this.quickMeals = [];
    this.editingPurchase = "";
    this.purchaseName = "";
    this.purchaseGrams = "";
    this.quickName = "";
    this.quickMinutes = "";
    this.shoppingOnly = false;
    this.choosingDuration = false;
    this.choosingMeal = false;
    if (Array.isArray(saved.shopping)) {
      for (var item of saved.shopping) {
        if (item && validKitchenText(item.id) && validKitchenText(item.name) &&
            Number.isFinite(item.grams) && item.grams >= 0 && item.grams <= STOCK_GRAMS_LIMIT) {
          item.id = foodForm(item.name) || item.id;
          this.handwritten.push(item);
        }
      }
    }
    if (Array.isArray(saved.schedule)) {
      for (var task of saved.schedule) {
        if (task && this.weekDates.includes(task.date) && validKitchenText(task.recipeId) &&
            task.servings === validServingCount(task.servings) && validKitchenText(task.name) &&
            Number.isInteger(task.minutes) && task.minutes >= 0 && task.minutes <= LOCAL_TOOLS.maxMinutes) {
          this.quickMeals.push(task);
        }
      }
    }
  }

  /* 两份独立清单共用一次本机写入，失败时保留原来的页面 */
  function saveTools(shopping, schedule) {
    var next = { shopping: shopping, schedule: schedule, receipts: this.receipts };
    if (!writeStoredJson(this.toolsKey, next)) {
      vant.showToast("未保存，请检查本机空间");
      return false;
    }
    this.applyTools(shopping, schedule, this.receipts);
    return true;
  }

  /* 等本机清单和相关库存都写入成功后，再更新页面和编辑状态 */
  function applyTools(shopping, schedule, receipts) {
    this.receipts = receipts;
    if (!shopping.length) {
      this.shoppingOnly = false;
    }
    if (this.editingPurchase && !findRecipeInList(shopping, this.editingPurchase)) {
      this.clearPurchaseDraft();
    }
    this.handwritten = shopping;
    this.quickMeals = schedule;
  }

  /* 重复填写同一食材时更新计划购买量，空克重表示只记名称 */
  function addPurchase() {
    var name = markdownText(this.purchaseName).trim();
    var grams = Number(this.purchaseGrams);
    if (!name || name.length > LOCAL_TOOLS.maxName) {
      vant.showToast("请填写食材名称");
      return;
    }
    if (this.purchaseGrams !== "" && (!Number.isFinite(grams) || grams < 1 / STOCK_PRECISION || grams > STOCK_GRAMS_LIMIT)) {
      vant.showToast("请填写有效的克数，也可以留空");
      return;
    }
    var id = kitchenIngredientId(name);
    var list = clonePlainData(this.handwritten);
    if (this.editingPurchase && this.editingPurchase !== id) {
      if (findRecipeInList(list, id)) {
        vant.showToast("清单里已有这种食材，可直接修改原来那一行");
        return;
      }
      var old = findRecipeInList(list, this.editingPurchase);
      if (old) {
        old.id = id;
      }
    }
    var item = findRecipeInList(list, id);
    if (!item) {
      if (list.length >= LOCAL_TOOLS.maxItems) {
        vant.showToast("清单已满，先移除买完的食材");
        return;
      }
      item = { id: id };
      list.push(item);
    }
    item.name = name;
    item.grams = roundStockGrams(grams);
    storeMarkdown(item, "name", this.purchaseName);
    delete item.checkedGrams;
    if (this.saveTools(list, this.quickMeals)) {
      this.clearPurchaseDraft();
    }
  }

  /* 取消编辑保留原来那行，下一次输入仍可新增 */
  function clearPurchaseDraft() {
    this.editingPurchase = "";
    this.purchaseName = "";
    this.purchaseGrams = "";
  }

  /* 点击手写食材可以补克重，写回后会重新确认勾选状态 */
  function editPurchase(item) {
    this.editingPurchase = item.id;
    this.purchaseName = item.nameMarkdown || item.name;
    this.purchaseGrams = item.grams || "";
    this.$refs.purchaseInput.focus();
  }

  /* 只移除手写部分，菜单仍然需要的食材会自动保留 */
  function removePurchase(id) {
    var list = [];
    for (var item of this.handwritten) {
      if (item.id !== id) {
        list.push(item);
      }
    }
    this.saveTools(list, this.quickMeals);
  }

  /* 直接用手写清单选菜，未入库的食材不计入现有库存 */
  function findShoppingRecipes() {
    this.handleResetHomeFilters();
    this.shoppingOnly = true;
    this.activeTab = "home";
    this.kitchenOpen = false;
  }

  /* 同时列出临时安排和菜单中待做的菜，供排时和提醒共用 */
  function timedMeals() {
    return combineMealTimes(this.weekMeals, this.quickMeals, this.dishIndex, this.weekDates);
  }

  /* 每天只计算当天的任务，避免把明天的菜排到今天 */
  function timedDay() {
    var result = [];
    for (var meal of this.timedMeals) {
      if (meal.date === this.selectedDay) {
        result.push(meal);
      }
    }
    return result;
  }

  /* 两个输入入口轮流展开，避免同时显示一长串表单 */
  function toggleMealPicker() {
    this.choosingDuration = false;
    this.choosingMeal = !this.choosingMeal;
  }

  /* 输入耗时时仍保留上次的菜谱搜索词 */
  function toggleQuickDuration() {
    this.choosingMeal = false;
    this.choosingDuration = !this.choosingDuration;
  }

  /* 按钮直接说明再次点击会发生什么 */
  function durationLabel() {
    if (this.choosingDuration) {
      return "收起";
    }
    return "填耗时";
  }

  /* 用户既能点选菜谱，也能只给自己的事情填一个预计时长 */
  function addQuickTask(dish, cooker) {
    var name = markdownText(this.quickName).trim();
    var minutes = Number(this.quickMinutes);
    var id = "";
    if (cooker) {
      name = cooker.name;
      minutes = cooker.hands + cooker.machine;
    }
    if (dish) {
      id = dish.id;
      name = dish.name;
      minutes = 0;
    } else {
      if (!name || !Number.isInteger(minutes) || minutes < 1 || minutes > LOCAL_TOOLS.maxMinutes) {
        vant.showToast("填好任务名称和 1 至 " + LOCAL_TOOLS.maxMinutes + " 之间的整数分钟");
        return;
      }
      id = "kitchen_" + newKitchenId();
    }
    var list = [];
    for (var item of this.quickMeals) {
      if (this.weekDates.includes(item.date)) {
        list.push(item);
      }
    }
    if (list.length >= LOCAL_TOOLS.maxItems) {
      vant.showToast("临时安排已满，请先移除一些任务");
      return;
    }
    var task = {
      date: this.selectedDay, recipeId: id, name: name,
      servings: this.currentServings, minutes: minutes
    };
    if (cooker) {
      task.cooker = true;
      task.hands = cooker.hands;
      task.keepWarm = cooker.keepWarm;
    } else if (!dish) {
      storeMarkdown(task, "name", this.quickName);
    }
    list.push(task);
    if (this.saveTools(this.handwritten, list)) {
      if (!cooker) {
        this.quickName = "";
        this.quickMinutes = "";
      }
      this.choosingDuration = false;
      this.choosingMeal = false;
      this.planSearch = "";
    }
  }

  /* 出锅、转入菜单和手动移除都只处理指定日期的那一项 */
  function removeQuickTask(date, id) {
    var list = [];
    for (var item of this.quickMeals) {
      if (item.date !== date || item.recipeId !== id) {
        list.push(item);
      }
    }
    if (list.length !== this.quickMeals.length) {
      return this.saveTools(this.handwritten, list);
    }
    return true;
  }

  /* 同一个选菜面板根据入口决定加入菜单还是只算时间 */
  function chooseDish(dish) {
    if (this.kitchenTab === "schedule") {
      this.addQuickTask(dish);
      return;
    }
    this.addMeal(dish);
  }

  return {
    data: toolsState,
    mounted: loadTools,
    watch: { toolsKey: loadTools },
    computed: { durationLabel: durationLabel, toolsKey: toolsKey, timedMeals: timedMeals, timedDay: timedDay },
    methods: {
      toggleMealPicker: toggleMealPicker, toggleQuickDuration: toggleQuickDuration,
      clearPurchaseDraft: clearPurchaseDraft, saveTools: saveTools, applyTools: applyTools,
      addPurchase: addPurchase, editPurchase: editPurchase,
      removePurchase: removePurchase, findShoppingRecipes: findShoppingRecipes,
      addQuickTask: addQuickTask, removeQuickTask: removeQuickTask, chooseDish: chooseDish
    }
  };
}
